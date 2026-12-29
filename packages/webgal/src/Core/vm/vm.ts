/**
 * WebGAL Microkernel VM:
 * - Explicit `VMState` machine (`IDLE | RUNNING | SUSPENDED_INPUT | SUSPENDED_PERFORM | WAITING_IO`)
 * - Iterative `while (true)` dispatch loop with separated budgets (`maxControlSteps`, `maxCommandSteps`)
 * - Unified `WAITING_IO` async convergence with `ioToken` preemption guard
 * - 5-layer variable scopes (`const` folded, `local`, non-persistent `temp`, `stage`, `global` + `pluginSlice`)
 * - Zero-copy hot path for static instructions
 * - `WAIT_PERFORM` named barrier & `blockingInput` overlay plugin suspend/resume protocol
 * - Dev Trace Hook with SourceMap macro expansion stack
 */
import {
  createAnchorForPc,
  ICompiledInstruction,
  ICompiledScene,
  IEvalContext,
  InstrFlags,
  IPersistAnchor,
  ISourceMapFrame,
  IStageQueryContext,
  isControlOp,
  OpCode,
  VarScope,
  VMState,
} from '@webgal/compiler/ir';
import type { ICommandExecContext, IPluginPerformLike, IVMResumePayload } from '@webgal/compiler/plugin';
import type { PluginHost } from '@/Core/plugin/pluginHost';
import { logger } from '@/Core/util/logger';

export const DEFAULT_MAX_CONTROL_STEPS = 10_000;
export const DEFAULT_MAX_COMMAND_STEPS = 1_000;
export const DEFAULT_MAX_CALL_STACK_DEPTH = 64;

export interface IVMTraceEvent {
  readonly sceneId: string;
  readonly pc: number;
  readonly op: OpCode;
  readonly cmdName?: string;
  readonly frames?: readonly ISourceMapFrame[];
}

export type VMTraceHook = (event: IVMTraceEvent) => void;

export interface IVMCallFrame {
  readonly kind: 'macro' | 'scene';
  readonly sceneId: string;
  readonly sceneName: string;
  readonly sceneUrl: string;
  readonly returnPc: number;
  readonly locals: Record<string, unknown>;
  readonly writeReturnTo?: string;
  readonly compiledScene?: ICompiledScene;
}

export interface IVMHostAdapter {
  getPluginHost(): PluginHost;
  getEvalContext(): IEvalContext;
  getStageQuery(): IStageQueryContext;
  getVar(name: string): unknown;
  setVar(name: string, value: unknown, scope?: VarScope): void;
  getLocals(): Record<string, unknown>;
  setLocals(locals: Record<string, unknown>): void;
  executeBuiltinCommand(
    cmdName: string,
    args: Readonly<Record<string, unknown>>,
    instr: ICompiledInstruction,
  ): { perform?: IPluginPerformLike | void; pause?: boolean };
  onWaitPerform(
    target: string,
    canSkip: boolean,
    onDone: () => void,
  ): boolean; // returns true if VM must suspend
  onSkipWaitPerform?(target: string): void;
  onSyncPc?(pc: number): void;
  onSceneChange(sceneRef: string): void;
  onSaveBacklog?(): void;
  onCheckRead?(anchor: IPersistAnchor): void;
  onSceneEnded?(): void;
  onAfterResume?(): void;
  onArrangePluginPerform?(perform: IPluginPerformLike, cmdName: string): void;
  onLockSceneWriteSync?(locked: boolean): void;
  resolveMacro?(macroId: string): ICompiledScene | undefined;
}

export interface IVMStepOptions {
  maxControlSteps?: number;
  maxCommandSteps?: number;
  onBeforeInstruction?: (scene: ICompiledScene, pc: number, instr: ICompiledInstruction) => void;
}

export type VMStepStopReason =
  | 'yield'
  | 'scene_end'
  | 'suspended_input'
  | 'suspended_perform'
  | 'waiting_io'
  | 'budget_exceeded'
  | 'error';

export class WebGALVM {
  private _state: VMState = 'IDLE';
  private _currentScene: ICompiledScene | null = null;
  private _pc = 0;
  private _tempVars: Record<string, unknown> = {};
  private _macroTable = new Map<string, ICompiledScene>();
  private _callStack: IVMCallFrame[] = [];
  private _ioToken = 0;
  private _traceHooks = new Set<VMTraceHook>();
  private _pendingPerformCancel: (() => void) | null = null;
  private _suspendedPerformTarget = '';
  private _suspendedPerformCanSkip = false;
  private _inputResumeActive = false;

  public constructor(private host?: IVMHostAdapter) {}

  public bindHost(host: IVMHostAdapter): void {
    this.host = host;
  }

  public get state(): VMState {
    return this._state;
  }

  public get currentScene(): ICompiledScene | null {
    return this._currentScene;
  }

  public get pc(): number {
    return this._pc;
  }

  public set pc(value: number) {
    this._pc = Math.max(0, value);
    this.host?.onSyncPc?.(this._pc);
  }

  public get callStack(): readonly IVMCallFrame[] {
    return this._callStack;
  }

  public get tempVars(): Record<string, unknown> {
    return this._tempVars;
  }

  public clearTempVars(): void {
    this._tempVars = {};
  }

  public setTempVar(key: string, value: unknown): void {
    this._tempVars[key] = value;
  }

  public getTempVar(key: string): unknown {
    return this._tempVars[key];
  }

  public registerMacro(macroId: string, scene: ICompiledScene): void {
    this._macroTable.set(macroId, scene);
  }

  public registerMacros(macros: Record<string, ICompiledScene>): void {
    for (const [k, v] of Object.entries(macros)) {
      this._macroTable.set(k, v);
    }
  }

  public getMacro(macroId: string): ICompiledScene | undefined {
    return this._macroTable.get(macroId) ?? this.host?.resolveMacro?.(macroId);
  }

  public loadScene(scene: ICompiledScene, startPc = 0): void {
    this._currentScene = scene;
    this._pc = Math.max(0, startPc);
    this.host?.onSyncPc?.(this._pc);
    if (this._state === 'WAITING_IO') {
      this.setState('IDLE');
    }
  }

  public reset(): void {
    this._ioToken++;
    this._currentScene = null;
    this._pc = 0;
    this._tempVars = {};
    this._callStack = [];
    this._pendingPerformCancel?.();
    this._pendingPerformCancel = null;
    this._suspendedPerformTarget = '';
    this._suspendedPerformCanSkip = false;
    this._inputResumeActive = false;
    this.host?.onSyncPc?.(0);
    this.setState('IDLE');
  }

  public setState(next: VMState): void {
    this._state = next;
    this.host?.onLockSceneWriteSync?.(next === 'WAITING_IO');
  }

  public registerTraceHook(hook: VMTraceHook): () => void {
    this._traceHooks.add(hook);
    return () => this._traceHooks.delete(hook);
  }

  public isBlocked(): boolean {
    return (
      this._state === 'WAITING_IO' ||
      this._state === 'SUSPENDED_INPUT' ||
      this._state === 'SUSPENDED_PERFORM'
    );
  }

  public canSkipSuspendedPerform(): boolean {
    return this._state === 'SUSPENDED_PERFORM' && this._suspendedPerformCanSkip;
  }

  public skipSuspendedPerform(): boolean {
    if (!this.canSkipSuspendedPerform()) return false;
    const target = this._suspendedPerformTarget;
    const cancel = this._pendingPerformCancel;
    this._pendingPerformCancel = null;
    this._suspendedPerformTarget = '';
    this._suspendedPerformCanSkip = false;
    cancel?.();
    this.host?.onSkipWaitPerform?.(target);
    this.setState('IDLE');
    return true;
  }

  public getCurrentAnchor(): IPersistAnchor | null {
    if (!this._currentScene) return null;
    return createAnchorForPc(this._currentScene, this._pc);
  }

  /**
   * Unified async IO transition (`changeScene`, `callScene`, `loadGame`, `jumpFromBacklog`).
   * Increments `ioToken` so stale concurrent promises cannot clobber newer state.
   */
  public async transitionToWaitingIO<T>(
    task: (isLatest: () => boolean) => Promise<T>,
  ): Promise<{ applied: boolean; value?: T }> {
    const token = ++this._ioToken;
    this.setState('WAITING_IO');
    const isLatest = () => token === this._ioToken;
    try {
      const value = await task(isLatest);
      if (!isLatest()) {
        return { applied: false };
      }
      this.setState('IDLE');
      return { applied: true, value };
    } catch (e) {
      if (isLatest()) {
        this.setState('IDLE');
      }
      throw e;
    }
  }

  /**
   * Standard resume callback invoked by `blockingInput: true` overlay UI plugins.
   */
  public resumeFromInput(payload?: IVMResumePayload): void {
    if (this._state !== 'SUSPENDED_INPUT') {
      logger.warn('resumeFromInput called while VM is not in SUSPENDED_INPUT state', this._state);
      return;
    }
    this._inputResumeActive = false;
    this.setState('IDLE');

    if (payload?.setVars && this.host) {
      const scope = payload.setVarScope ?? 'stage';
      for (const [k, v] of Object.entries(payload.setVars)) {
        this.host.setVar(k, v, scope);
      }
    }

    if (payload?.changeScene && this.host) {
      this.host.onSceneChange(payload.changeScene);
      return;
    }

    if (payload?.jumpLabel && this._currentScene) {
      const targetPc = this._currentScene.labelMap[payload.jumpLabel.trim()];
      if (targetPc !== undefined) {
        this._pc = targetPc;
        this.host?.onSyncPc?.(this._pc);
      } else {
        logger.warn(`resumeFromInput target label not found: ${payload.jumpLabel}`);
      }
    }

    this.host?.onAfterResume?.();
  }

  /**
   * Iterative VM execution loop. Zero JS recursion.
   */
  public stepForward(options: IVMStepOptions = {}): VMStepStopReason {
    const host = this.host;
    if (!host) return 'error';
    if (this.isBlocked()) {
      return this._state === 'WAITING_IO'
        ? 'waiting_io'
        : this._state === 'SUSPENDED_INPUT'
        ? 'suspended_input'
        : 'suspended_perform';
    }
    if (!this._currentScene) {
      return 'scene_end';
    }

    const maxControlSteps = options.maxControlSteps ?? DEFAULT_MAX_CONTROL_STEPS;
    const maxCommandSteps = options.maxCommandSteps ?? DEFAULT_MAX_COMMAND_STEPS;
    let controlSteps = 0;
    let commandSteps = 0;

    const evalCtx = host.getEvalContext();
    host.getPluginHost().emitBeforeForward();
    this.setState('RUNNING');

    while (true) {
      const scene = this._currentScene;
      if (!scene) {
        this.setState('IDLE');
        return 'scene_end';
      }

      // End of current scene / macro frame
      if (this._pc >= scene.instructions.length) {
        if (this.tryPopMacroFrame()) {
          if (++controlSteps > maxControlSteps) {
            logger.error(`VM control step budget (${maxControlSteps}) exceeded during macro return`);
            this.setState('IDLE');
            return 'budget_exceeded';
          }
          continue;
        }
        this.setState('IDLE');
        host.onSceneEnded?.();
        return 'scene_end';
      }

      const pc = this._pc;
      this.host?.onSyncPc?.(pc);
      const instr = scene.instructions[pc];

      if (this._traceHooks.size > 0) {
        const frames = scene.sourceMap?.mappings[pc];
        for (const hook of this._traceHooks) {
          hook({ sceneId: scene.sceneId, pc, op: instr.op, cmdName: instr.cmdName, frames });
        }
      }

      options.onBeforeInstruction?.(scene, pc, instr);

      // Budget accounting separated by control vs command
      if (isControlOp(instr.op)) {
        if (++controlSteps > maxControlSteps) {
          logger.error(`VM control step budget (${maxControlSteps}) exceeded — possible infinite loop`);
          this.setState('IDLE');
          return 'budget_exceeded';
        }
      } else {
        if (++commandSteps > maxCommandSteps) {
          logger.error(`VM command step budget (${maxCommandSteps}) exceeded — possible -next loop`);
          this.setState('IDLE');
          return 'budget_exceeded';
        }
      }

      // Check `-when` guard on any instruction
      if (instr.whenIdx !== undefined) {
        const condFn = scene.exprs[instr.whenIdx];
        if (condFn && !condFn(evalCtx)) {
          this._pc = pc + 1;
          continue;
        }
      }

      switch (instr.op) {
        case OpCode.NOP: {
          this._pc = pc + 1;
          continue;
        }

        case OpCode.JUMP_STATIC: {
          if (instr.jumpTarget !== undefined) {
            this._pc = instr.jumpTarget;
          } else {
            this._pc = pc + 1;
          }
          continue;
        }

        case OpCode.JUMP_DYNAMIC: {
          const targetExpr = instr.targetExprIdx !== undefined ? scene.exprs[instr.targetExprIdx] : undefined;
          const targetName = targetExpr ? String(targetExpr(evalCtx)).trim() : '';
          const targetPc = scene.labelMap[targetName];
          if (targetPc !== undefined) {
            this._pc = targetPc;
          } else {
            logger.warn(`JUMP_DYNAMIC target label not found: ${targetName}`);
            this._pc = pc + 1;
          }
          continue;
        }

        case OpCode.IF: {
          const cond =
            instr.condIdx !== undefined
              ? Boolean(scene.exprs[instr.condIdx]?.(evalCtx))
              : Boolean(instr.staticArgs?.cond);
          if (cond) {
            this._pc = pc + 1;
          } else {
            let nextIdx = instr.branchNext;
            let jumped = false;
            while (nextIdx !== undefined && nextIdx < scene.instructions.length) {
              const br = scene.instructions[nextIdx];
              if (br.op === OpCode.ELSEIF) {
                const brCond =
                  br.condIdx !== undefined
                    ? Boolean(scene.exprs[br.condIdx]?.(evalCtx))
                    : Boolean(br.staticArgs?.cond);
                if (brCond) {
                  this._pc = nextIdx + 1;
                  jumped = true;
                  break;
                }
                nextIdx = br.branchNext;
              } else if (br.op === OpCode.ELSE || br.op === OpCode.ENDIF) {
                this._pc = nextIdx + 1;
                jumped = true;
                break;
              } else {
                break;
              }
            }
            if (!jumped) {
              this._pc = instr.blockEnd !== undefined ? instr.blockEnd + 1 : pc + 1;
            }
          }
          continue;
        }

        case OpCode.ELSEIF:
        case OpCode.ELSE: {
          this._pc = instr.blockEnd !== undefined ? instr.blockEnd + 1 : pc + 1;
          continue;
        }

        case OpCode.ENDIF: {
          this._pc = pc + 1;
          continue;
        }

        case OpCode.WHILE: {
          const cond =
            instr.condIdx !== undefined
              ? Boolean(scene.exprs[instr.condIdx]?.(evalCtx))
              : Boolean(instr.staticArgs?.cond);
          this._pc = cond ? pc + 1 : instr.blockEnd !== undefined ? instr.blockEnd + 1 : pc + 1;
          continue;
        }

        case OpCode.END_WHILE: {
          this._pc = instr.jumpTarget ?? pc + 1;
          continue;
        }

        case OpCode.SET_VAR: {
          const key = instr.varKey;
          const scope: VarScope = instr.varScope ?? 'stage';
          if (key) {
            const val =
              instr.evalIdx !== undefined
                ? scene.exprs[instr.evalIdx]?.(evalCtx)
                : instr.staticArgs?.value;
            host.setVar(key, val, scope);
          }
          this._pc = pc + 1;
          continue;
        }

        case OpCode.CALL_MACRO: {
          const macroId = instr.macroId ?? '';
          const macroScene = this.getMacro(macroId);
          if (!macroScene) {
            logger.warn(`Subroutine macro not found: ${macroId}`);
            this._pc = pc + 1;
            continue;
          }
          if (this._callStack.length >= DEFAULT_MAX_CALL_STACK_DEPTH) {
            logger.error(`Macro call stack exceeded ${DEFAULT_MAX_CALL_STACK_DEPTH}`);
            this._pc = pc + 1;
            continue;
          }

          const staticArgs = instr.staticArgs ?? {};
          const dynArgs =
            instr.evalIdx !== undefined
              ? (scene.exprs[instr.evalIdx]?.(evalCtx) as Record<string, unknown> | undefined)
              : undefined;
          const mergedCallArgs = dynArgs ? { ...staticArgs, ...dynArgs } : staticArgs;
          const inheritArgs = Boolean(mergedCallArgs.inheritArgs);
          const writeReturnTo =
            typeof mergedCallArgs.writeReturnTo === 'string' ? mergedCallArgs.writeReturnTo : undefined;

          const currentLocals = host.getLocals();
          const nextLocals: Record<string, unknown> = { ...(macroScene.defaultArgs ?? {}) };
          if (inheritArgs) {
            Object.assign(nextLocals, currentLocals);
          }
          for (const [k, v] of Object.entries(mergedCallArgs)) {
            if (k !== 'inheritArgs' && k !== 'writeReturnTo') {
              nextLocals[k] = v;
            }
          }

          this._callStack.push({
            kind: 'macro',
            sceneId: scene.sceneId,
            sceneName: scene.sceneName,
            sceneUrl: scene.sceneUrl,
            returnPc: pc + 1,
            locals: { ...currentLocals },
            writeReturnTo,
            compiledScene: scene,
          });
          host.setLocals(nextLocals);
          this._currentScene = macroScene;
          this._pc = 0;
          continue;
        }

        case OpCode.RETURN: {
          const retVal =
            instr.evalIdx !== undefined
              ? scene.exprs[instr.evalIdx]?.(evalCtx)
              : instr.staticArgs?.value ?? '';
          if (this.tryPopMacroFrame(retVal)) {
            continue;
          }
          this._pc = pc + 1;
          this.setState('IDLE');
          host.onSceneEnded?.();
          return 'scene_end';
        }

        case OpCode.WAIT_PERFORM: {
          const target =
            instr.targetExprIdx !== undefined
              ? String(scene.exprs[instr.targetExprIdx]?.(evalCtx) ?? '')
              : instr.waitTarget ?? '';
          const canSkip = Boolean(instr.canSkip || (instr.flags & InstrFlags.CAN_SKIP));
          this._pc = pc + 1;

          let resolvedSync = false;
          const shouldSuspend = host.onWaitPerform(target, canSkip, () => {
            if (this._state === 'SUSPENDED_PERFORM') {
              this._pendingPerformCancel = null;
              this._suspendedPerformTarget = '';
              this._suspendedPerformCanSkip = false;
              this.setState('IDLE');
              host.onAfterResume?.();
            } else {
              resolvedSync = true;
            }
          });
          if (shouldSuspend && !resolvedSync) {
            this._suspendedPerformTarget = target;
            this._suspendedPerformCanSkip = canSkip;
            this.setState('SUSPENDED_PERFORM');
            return 'suspended_perform';
          }
          continue;
        }

        case OpCode.CALL_CMD: {
          const cmdName = instr.cmdName ?? 'say';
          const isDynamic = (instr.flags & InstrFlags.HAS_DYNAMIC) !== 0;

          // Zero-copy hot path for static instructions!
          const args: Readonly<Record<string, unknown>> =
            isDynamic && instr.evalIdx !== undefined
              ? { ...(instr.staticArgs ?? {}), ...(scene.exprs[instr.evalIdx]?.(evalCtx) as Record<string, unknown>) }
              : instr.staticArgs ?? {};

          // Record read history using stable anchor
          host.onCheckRead?.(createAnchorForPc(scene, pc));

          // Plugin command dispatch
          const pluginCmd = host.getPluginHost().getCommand(cmdName);
          if (pluginCmd) {
            const isBlocking = Boolean(pluginCmd.blockingInput || (instr.flags & InstrFlags.BLOCKING_INPUT));
            this._pc = pc + 1;

            if (isBlocking) {
              this._inputResumeActive = true;
              this.setState('SUSPENDED_INPUT');
            }

            const execCtx: ICommandExecContext = {
              sceneId: scene.sceneId,
              pc,
              evalCtx,
              stage: host.getStageQuery(),
              getVar: (n) => host.getVar(n),
              setVar: (n, v, s) => host.setVar(n, v, s),
              getPluginState: (k) => host.getPluginHost().getSliceState(k),
              setPluginState: (k, u) => host.getPluginHost().setSliceState(k, u),
              resume: (payload) => this.resumeFromInput(payload),
            };

            const perform = pluginCmd.execute({ ...args }, execCtx);
            if (perform) {
              host.onArrangePluginPerform?.(perform, cmdName);
            }
            if (isBlocking && this._inputResumeActive) {
              return 'suspended_input';
            }

            const autoNext = Boolean(pluginCmd.autoNext || (instr.flags & InstrFlags.AUTO_NEXT));
            if (autoNext && !this.isBlocked()) {
              continue;
            }
            this.setState('IDLE');
            return 'yield';
          }

          // Built-in command dispatch
          const res = host.executeBuiltinCommand(cmdName, args, instr);
          const isAutoNext = (instr.flags & InstrFlags.AUTO_NEXT) !== 0;
          const isNotEnd = (instr.flags & InstrFlags.NOT_END) !== 0;

          if (this._state === 'WAITING_IO') {
            return 'waiting_io';
          }

          this._pc = pc + 1;
          this.host?.onSyncPc?.(this._pc);

          if (cmdName === 'say' && !isNotEnd) {
            host.onSaveBacklog?.();
          }

          if (isAutoNext && !res.pause && !this.isBlocked()) {
            continue;
          }

          this.setState('IDLE');
          return 'yield';
        }
      }
    }
  }

  private tryPopMacroFrame(returnValue: unknown = ''): boolean {
    const frame = this._callStack.pop();
    if (!frame) return false;
    if (frame.kind === 'macro' && frame.compiledScene && this.host) {
      this.host.setLocals(frame.locals);
      if (frame.writeReturnTo) {
        this.host.setVar(frame.writeReturnTo, returnValue, 'stage');
      }
      this._currentScene = frame.compiledScene;
      this._pc = frame.returnPc;
      return true;
    }
    return false;
  }
}
