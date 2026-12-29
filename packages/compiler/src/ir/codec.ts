/**
 * Compact IR tuple codec & stable persistence anchor resolver.
 * Zero Node/DOM dependencies.
 */
import {
  CompactInstructionTuple,
  ExprFn,
  ICompiledChoiceOption,
  ICompiledInstruction,
  ICompiledScene,
  ICompiledSceneJSON,
  IPersistAnchor,
  ISceneSourceMap,
  OpCode,
  VarScope,
} from './types.js';

export const CONST_POOL_REF_PREFIX = '\u0000cp:';

/**
 * Helper used during encoding to store string deduplication indices cleanly.
 */
export class ConstPoolBuilder {
  private readonly pool: string[] = [];
  private readonly indexMap = new Map<string, number>();

  public intern(value: string): number {
    const existing = this.indexMap.get(value);
    if (existing !== undefined) {
      return existing;
    }
    const idx = this.pool.length;
    this.pool.push(value);
    this.indexMap.set(value, idx);
    return idx;
  }

  public toArray(): string[] {
    return this.pool.slice();
  }
}

export function encodeInstructionTuple(
  instr: ICompiledInstruction,
  pool: ConstPoolBuilder,
): CompactInstructionTuple {
  const payload: Record<string, unknown> = {};
  let hasField = false;

  const set = (k: string, v: unknown) => {
    if (v !== undefined) {
      payload[k] = v;
      hasField = true;
    }
  };

  set('sayOrdinal', instr.sayOrdinal);
  set('checkpointId', instr.checkpointId);
  if (instr.nearestLabel !== undefined) {
    set('nearestLabelIdx', pool.intern(instr.nearestLabel));
  }
  set('textId', instr.textId);
  set('whenIdx', instr.whenIdx);
  set('condIdx', instr.condIdx);
  set('blockEnd', instr.blockEnd);
  set('branchNext', instr.branchNext);
  set('jumpTarget', instr.jumpTarget);
  set('targetExprIdx', instr.targetExprIdx);
  if (instr.waitTarget !== undefined) {
    set('waitTargetIdx', pool.intern(instr.waitTarget));
  }
  set('canSkip', instr.canSkip);
  if (instr.macroId !== undefined) {
    set('macroIdIdx', pool.intern(instr.macroId));
  }
  set('cmdId', instr.cmdId);
  if (instr.cmdName !== undefined) {
    set('cmd', pool.intern(instr.cmdName));
  }
  if (instr.varKey !== undefined) {
    set('varKeyIdx', pool.intern(instr.varKey));
  }
  set('varScope', instr.varScope);
  set('evalIdx', instr.evalIdx);
  set('sourceLine', instr.sourceLine);

  if (instr.staticArgs !== undefined) {
    const encodedArgs: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(instr.staticArgs)) {
      if (typeof v === 'string') {
        encodedArgs[k] = `${CONST_POOL_REF_PREFIX}${pool.intern(v)}`;
      } else {
        encodedArgs[k] = v;
      }
    }
    set('staticArgs', encodedArgs);
  }

  if (instr.choices !== undefined) {
    set(
      'choices',
      instr.choices.map((c) => {
        const out: Record<string, unknown> = {};
        if (c.textId !== undefined) out.textId = c.textId;
        if (c.label !== undefined) out.label = `${CONST_POOL_REF_PREFIX}${pool.intern(c.label)}`;
        if (c.lockedText !== undefined) out.lockedText = `${CONST_POOL_REF_PREFIX}${pool.intern(c.lockedText)}`;
        if (c.target !== undefined) {
          out.target = typeof c.target === 'string' ? `${CONST_POOL_REF_PREFIX}${pool.intern(c.target)}` : c.target;
        }
        if (c.jumpToScene !== undefined) out.jumpToScene = c.jumpToScene;
        if (c.visibleWhenIdx !== undefined) out.visibleWhenIdx = c.visibleWhenIdx;
        if (c.enabledWhenIdx !== undefined) out.enabledWhenIdx = c.enabledWhenIdx;
        return out;
      }),
    );
  }

  return [instr.op, instr.flags, hasField ? payload : null];
}

function resolvePoolRef(value: unknown, constPool: readonly string[]): unknown {
  if (typeof value === 'string' && value.startsWith(CONST_POOL_REF_PREFIX)) {
    const idx = Number(value.slice(CONST_POOL_REF_PREFIX.length));
    if (Number.isInteger(idx) && idx >= 0 && idx < constPool.length) {
      return constPool[idx];
    }
  }
  return value;
}

function deepFreezeShallowArgs(args: Record<string, unknown>): Readonly<Record<string, unknown>> {
  return Object.freeze(args);
}

export function decodeInstructionTuple(
  tuple: CompactInstructionTuple,
  constPool: readonly string[],
): ICompiledInstruction {
  const [op, flags, p] = tuple;
  if (!p) {
    return Object.freeze({ op, flags });
  }

  const instr: Record<string, unknown> = { op, flags };

  if (p.sayOrdinal !== undefined) instr.sayOrdinal = p.sayOrdinal;
  if (p.checkpointId !== undefined) instr.checkpointId = p.checkpointId;
  if (typeof p.nearestLabelIdx === 'number') instr.nearestLabel = constPool[p.nearestLabelIdx];
  if (p.textId !== undefined) instr.textId = p.textId;
  if (p.whenIdx !== undefined) instr.whenIdx = p.whenIdx;
  if (p.condIdx !== undefined) instr.condIdx = p.condIdx;
  if (p.blockEnd !== undefined) instr.blockEnd = p.blockEnd;
  if (p.branchNext !== undefined) instr.branchNext = p.branchNext;
  if (p.jumpTarget !== undefined) instr.jumpTarget = p.jumpTarget;
  if (p.targetExprIdx !== undefined) instr.targetExprIdx = p.targetExprIdx;
  if (typeof p.waitTargetIdx === 'number') instr.waitTarget = constPool[p.waitTargetIdx];
  if (p.canSkip !== undefined) instr.canSkip = p.canSkip;
  if (typeof p.macroIdIdx === 'number') instr.macroId = constPool[p.macroIdIdx];
  if (p.cmdId !== undefined) instr.cmdId = p.cmdId;
  if (typeof p.cmd === 'number') instr.cmdName = constPool[p.cmd];
  if (typeof p.varKeyIdx === 'number') instr.varKey = constPool[p.varKeyIdx];
  if (p.varScope !== undefined) instr.varScope = p.varScope as VarScope;
  if (p.evalIdx !== undefined) instr.evalIdx = p.evalIdx;
  if (p.sourceLine !== undefined) instr.sourceLine = p.sourceLine;

  if (p.staticArgs && typeof p.staticArgs === 'object') {
    const decoded: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(p.staticArgs as Record<string, unknown>)) {
      decoded[k] = resolvePoolRef(v, constPool);
    }
    instr.staticArgs = deepFreezeShallowArgs(decoded);
  }

  if (Array.isArray(p.choices)) {
    const decodedChoices: ICompiledChoiceOption[] = p.choices.map((raw) => {
      const c = raw as Record<string, unknown>;
      return Object.freeze({
        ...(c.textId !== undefined ? { textId: c.textId as string } : {}),
        ...(c.label !== undefined ? { label: resolvePoolRef(c.label, constPool) as string } : {}),
        ...(c.lockedText !== undefined ? { lockedText: resolvePoolRef(c.lockedText, constPool) as string } : {}),
        ...(c.target !== undefined ? { target: resolvePoolRef(c.target, constPool) as number | string } : {}),
        ...(c.jumpToScene !== undefined ? { jumpToScene: Boolean(c.jumpToScene) } : {}),
        ...(typeof c.visibleWhenIdx === 'number' ? { visibleWhenIdx: c.visibleWhenIdx } : {}),
        ...(typeof c.enabledWhenIdx === 'number' ? { enabledWhenIdx: c.enabledWhenIdx } : {}),
      });
    });
    instr.choices = Object.freeze(decodedChoices);
  }

  return Object.freeze(instr as unknown as ICompiledInstruction);
}

export function decodeCompiledScene(
  json: ICompiledSceneJSON,
  exprs: readonly ExprFn[] = [],
  sourceMap?: ISceneSourceMap,
): ICompiledScene {
  const instructions = json.instructions.map((t) => decodeInstructionTuple(t, json.constPool));
  const checkpointMap: Record<string, number> = json.checkpointMap ? { ...json.checkpointMap } : {};
  if (!json.checkpointMap) {
    for (let i = 0; i < instructions.length; i++) {
      const cp = instructions[i].checkpointId;
      if (cp) {
        checkpointMap[cp] = i;
      }
    }
  }
  return {
    sceneId: json.sceneId,
    sceneName: json.sceneName,
    sceneUrl: json.sceneUrl,
    labelMap: json.labelMap,
    checkpointMap,
    instructions: Object.freeze(instructions),
    exprs: Object.freeze(exprs.slice()),
    assets: json.assets,
    subScenes: json.subScenes,
    ...(json.dynamicContracts ? { dynamicContracts: json.dynamicContracts } : {}),
    ...(sourceMap ? { sourceMap } : {}),
  };
}

/**
 * Resolve a stable persistence anchor to a runtime instruction PC.
 * Priority: checkpointId -> (label + sayOrdinal) -> sayOrdinal -> legacySentenceId -> 0.
 */
export function resolveAnchorToPc(scene: ICompiledScene, anchor: IPersistAnchor): number {
  const len = scene.instructions.length;
  if (len === 0) return 0;

  // 1. Explicit checkpointId (most stable across script edits and macro expansion)
  if (anchor.checkpointId !== undefined) {
    const cpPc = scene.checkpointMap[anchor.checkpointId];
    if (cpPc !== undefined && cpPc >= 0 && cpPc < len) {
      return cpPc;
    }
  }

  // 2. (label + sayOrdinal) match
  if (anchor.label !== undefined && anchor.sayOrdinal !== undefined) {
    const exactMatch = scene.instructions.findIndex(
      (instr) => instr.nearestLabel === anchor.label && instr.sayOrdinal === anchor.sayOrdinal,
    );
    if (exactMatch >= 0) {
      return exactMatch;
    }
    // Nearest sayOrdinal >= requested after label start
    const labelStart = scene.labelMap[anchor.label];
    if (labelStart !== undefined) {
      for (let i = labelStart; i < len; i++) {
        const instr = scene.instructions[i];
        if (instr.sayOrdinal !== undefined && instr.sayOrdinal >= anchor.sayOrdinal) {
          return i;
        }
      }
      return Math.min(labelStart, len - 1);
    }
  }

  // 3. Scene-wide sayOrdinal
  if (anchor.sayOrdinal !== undefined) {
    for (let i = 0; i < len; i++) {
      if (scene.instructions[i].sayOrdinal === anchor.sayOrdinal) {
        return i;
      }
    }
  }

  // 4. Label alone
  if (anchor.label !== undefined) {
    const labelStart = scene.labelMap[anchor.label];
    if (labelStart !== undefined && labelStart >= 0 && labelStart < len) {
      return labelStart;
    }
  }

  // 5. Legacy sourceLine / sentenceId fallback
  if (anchor.legacySentenceId !== undefined && anchor.legacySentenceId >= 0) {
    const bySourceLine = scene.instructions.findIndex(
      (instr) => instr.sourceLine === anchor.legacySentenceId,
    );
    if (bySourceLine >= 0) {
      return bySourceLine;
    }
    return Math.min(anchor.legacySentenceId, len - 1);
  }

  return 0;
}

/**
 * Create a stable persistence anchor for the given instruction PC.
 * Typically points at the most recently executed or current say/checkpoint instruction.
 */
export function createAnchorForPc(scene: ICompiledScene, pc: number): IPersistAnchor {
  const clamped = Math.max(0, Math.min(pc, Math.max(0, scene.instructions.length - 1)));
  const instr = scene.instructions[clamped];
  const anchor: {
    sceneId: string;
    label?: string;
    sayOrdinal?: number;
    checkpointId?: string;
    legacySentenceId?: number;
  } = {
    sceneId: scene.sceneId,
  };
  if (instr) {
    if (instr.nearestLabel !== undefined) anchor.label = instr.nearestLabel;
    if (instr.sayOrdinal !== undefined) anchor.sayOrdinal = instr.sayOrdinal;
    if (instr.checkpointId !== undefined) anchor.checkpointId = instr.checkpointId;
    if (instr.sourceLine !== undefined) anchor.legacySentenceId = instr.sourceLine;
  }
  return anchor;
}

export function isControlOp(op: OpCode): boolean {
  return (
    op === OpCode.IF ||
    op === OpCode.ELSEIF ||
    op === OpCode.ELSE ||
    op === OpCode.ENDIF ||
    op === OpCode.WHILE ||
    op === OpCode.END_WHILE ||
    op === OpCode.JUMP_STATIC ||
    op === OpCode.JUMP_DYNAMIC ||
    op === OpCode.CALL_MACRO ||
    op === OpCode.RETURN ||
    op === OpCode.NOP
  );
}
