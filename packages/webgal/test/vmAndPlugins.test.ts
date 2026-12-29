import { describe, expect, test, vi } from 'vitest';
import {
  decodeCompiledScene,
  ICompiledSceneJSON,
  InstrFlags,
  OpCode,
  resolveAnchorToPc,
  VarScope,
} from '@webgal/compiler/ir';
import type { WebGALPlugin } from '@webgal/compiler/plugin';
import { WebGALVM } from '@/Core/vm/vm';
import { PluginHost } from '@/Core/plugin/pluginHost';
import { createEvalContext } from '@/Core/vm/scope';
import { createStageQuery } from '@/Core/vm/stageQuery';
import { TimelineScheduler } from '@/Core/Modules/perform/timelineScheduler';
import type { IStageState } from '@/Core/Modules/stage/stageInterface';

const createEmptyStageState = (): IStageState => ({
  oldBgName: '',
  bgName: '',
  figName: '',
  figNameLeft: '',
  figNameRight: '',
  figNameLeft13: '',
  figNameRight13: '',
  figNameLeft14: '',
  figNameRight14: '',
  freeFigure: [],
  characterFigures: [],
  figureAssociatedAnimation: [],
  isRead: false,
  showText: '',
  showTextSize: -1,
  showName: '',
  command: '',
  choose: [],
  vocal: '',
  playVocal: '',
  vocalVolume: 100,
  bgm: { src: '', enter: 0, volume: 100 },
  uiSe: '',
  miniAvatar: '',
  GameVar: {},
  effects: [],
  animationSettings: [],
  bgFilter: '',
  bgTransform: '',
  PerformList: [],
  currentDialogKey: 'initial',
  live2dMotion: [],
  live2dExpression: [],
  live2dBlink: [],
  live2dFocus: [],
  currentConcatDialogPrev: '',
  currentDialogSegments: [],
  isDialogNotend: false,
  enableFilm: '',
  isDisableTextbox: false,
  replacedUIlable: {},
  figureMetaData: {},
});

function createTestHarness(plugins: WebGALPlugin<any>[] = []) {
  const pluginHost = new PluginHost();
  pluginHost.registerAll(plugins);

  const stageState = createEmptyStageState();
  let locals: Record<string, unknown> = {};
  const globalVars: Record<string, unknown> = {};
  const stageQuery = createStageQuery(() => stageState);
  const vm = new WebGALVM();

  const evalCtx = createEvalContext({
    getLocals: () => locals,
    getTempVars: () => vm.tempVars,
    getStageVars: () => stageState.GameVar,
    getGlobalVars: () => globalVars,
    getFullStage: () => stageState,
    getUserData: () => ({ globalGameVar: globalVars }),
    getStageQuery: () => stageQuery,
    getPluginHost: () => pluginHost,
  });

  const setVar = (name: string, value: unknown, scope: VarScope = 'stage') => {
    if (scope === 'local') locals[name] = value;
    else if (scope === 'temp') vm.setTempVar(name, value);
    else if (scope === 'global') globalVars[name] = value;
    else stageState.GameVar[name] = value as any;
  };
  const getVar = (name: string) => evalCtx.get(name);

  pluginHost.bindVarAccessors(getVar, setVar);

  const executedCommands: Array<{ cmdName: string; args: Record<string, unknown> }> = [];
  const activePerforms = new Set<string>();
  const waitCallbacks = new Map<string, () => void>();
  let backlogSavedCount = 0;
  let resumedCount = 0;

  vm.bindHost({
    getPluginHost: () => pluginHost,
    getEvalContext: () => evalCtx,
    getStageQuery: () => stageQuery,
    getVar,
    setVar,
    getLocals: () => locals,
    setLocals: (next) => {
      locals = next;
    },
    executeBuiltinCommand: (cmdName, args) => {
      executedCommands.push({ cmdName, args: { ...args } });
      return {};
    },
    onWaitPerform: (target, _canSkip, onDone) => {
      if (!activePerforms.has(target)) {
        onDone();
        return false;
      }
      waitCallbacks.set(target, onDone);
      return true;
    },
    onSkipWaitPerform: (target) => {
      activePerforms.delete(target);
      waitCallbacks.delete(target);
    },
    onSceneChange: () => {},
    onSaveBacklog: () => {
      backlogSavedCount++;
    },
    onAfterResume: () => {
      resumedCount++;
    },
  });

  return {
    vm,
    pluginHost,
    stageState,
    stageQuery,
    globalVars,
    evalCtx,
    executedCommands,
    activePerforms,
    completePerform: (target: string) => {
      activePerforms.delete(target);
      const cb = waitCallbacks.get(target);
      if (cb) {
        waitCallbacks.delete(target);
        cb();
      }
    },
    getBacklogSavedCount: () => backlogSavedCount,
    getResumedCount: () => resumedCount,
    getLocals: () => locals,
    setLocals: (l: Record<string, unknown>) => {
      locals = l;
    },
  };
}

describe('Microkernel VM & Plugin System', () => {
  test('iterative while loop executes 5,000 iterations with zero JS stack overflow', () => {
    const h = createTestHarness();
    const json: ICompiledSceneJSON = {
      sceneId: 'loop_stress',
      sceneName: 'loop_stress.txt',
      sceneUrl: './game/scene/loop_stress.txt',
      labelMap: {},
      constPool: ['i'],
      assets: [],
      subScenes: [],
      instructions: [
        [OpCode.SET_VAR, InstrFlags.AUTO_NEXT, { varKeyIdx: 0, varScope: 'temp', staticArgs: { value: 0 } }],
        [OpCode.WHILE, InstrFlags.HAS_DYNAMIC, { condIdx: 0, blockEnd: 3 }],
        [OpCode.SET_VAR, InstrFlags.AUTO_NEXT | InstrFlags.HAS_DYNAMIC, { varKeyIdx: 0, varScope: 'temp', evalIdx: 1 }],
        [OpCode.END_WHILE, InstrFlags.NONE, { jumpTarget: 1 }],
      ],
    };
    const scene = decodeCompiledScene(json, [
      (ctx) => (ctx.get('i') as number) < 5000,
      (ctx) => (ctx.get('i') as number) + 1,
    ]);
    h.vm.loadScene(scene, 0);
    const reason = h.vm.stepForward({ maxControlSteps: 20_000, maxCommandSteps: 10_000 });
    expect(reason).toBe('scene_end');
    expect(h.vm.getTempVar('i')).toBe(5000);
  });

  test('control step budget trips safely on infinite loop', () => {
    const h = createTestHarness();
    const json: ICompiledSceneJSON = {
      sceneId: 'inf',
      sceneName: 'inf.txt',
      sceneUrl: './game/scene/inf.txt',
      labelMap: {},
      constPool: [],
      assets: [],
      subScenes: [],
      instructions: [
        [OpCode.WHILE, InstrFlags.NONE, { staticArgs: { cond: true }, blockEnd: 1 }],
        [OpCode.END_WHILE, InstrFlags.NONE, { jumpTarget: 0 }],
      ],
    };
    h.vm.loadScene(decodeCompiledScene(json, []), 0);
    const reason = h.vm.stepForward({ maxControlSteps: 50 });
    expect(reason).toBe('budget_exceeded');
    expect(h.vm.state).toBe('IDLE');
  });

  test('5-layer variable scope priority (local -> temp -> stage -> global -> pluginSlice) and temp exclusion', () => {
    const affinityPlugin: WebGALPlugin<{ alice: number }> = {
      name: 'affinity',
      stateSlice: {
        key: 'affinity',
        initialState: () => ({ alice: 10 }),
      },
    };
    const h = createTestHarness([affinityPlugin]);
    h.globalVars.x = 'global';
    expect(h.evalCtx.get('x')).toBe('global');

    h.stageState.GameVar.x = 'stage';
    expect(h.evalCtx.get('x')).toBe('stage');

    h.vm.setTempVar('x', 'temp');
    expect(h.evalCtx.get('x')).toBe('temp');

    h.setLocals({ x: 'local' });
    expect(h.evalCtx.get('x')).toBe('local');

    // Plugin slice lookup
    expect(h.evalCtx.get('affinity.alice')).toBe(10);

    // Temp vars do NOT exist in stage GameVar or serialized pluginSlices
    expect(h.stageState.GameVar.tempOnly).toBeUndefined();
    h.vm.setTempVar('tempOnly', 999);
    expect('tempOnly' in h.stageState.GameVar).toBe(false);
    expect('tempOnly' in h.pluginHost.serializeSlices()).toBe(false);
  });

  test('read-only stage query exposes figure/bg/exists/layerVisible deterministically', () => {
    const h = createTestHarness();
    h.stageState.bgName = './game/background/bg.webp';
    h.stageState.freeFigure = [{ key: 'hero', name: './game/figure/stand.webp', basePosition: 'center', left: 300, top: 100 }];
    h.stageState.effects = [
      { target: 'hero', transform: { scale: { x: 1.5, y: 1.5 }, alpha: 0.8 } },
      { target: 'hiddenFig', transform: { alpha: 0 } },
    ];

    expect(h.stageQuery.exists('bg-main')).toBe(true);
    expect(h.stageQuery.bg()?.src).toBe('./game/background/bg.webp');
    expect(h.stageQuery.figure('hero')).toMatchObject({ x: 300, y: 100, scaleX: 1.5, scaleY: 1.5, opacity: 0.8 });
    expect(h.stageQuery.layerVisible('hero')).toBe(true);
    expect(h.stageQuery.layerVisible('nonexistent')).toBe(false);
  });

  test('TimelineScheduler advances deterministically with timeScale and settle()', () => {
    const scheduler = new TimelineScheduler();
    const done = vi.fn();
    scheduler.schedule('t1', 1000, done);

    scheduler.tick(400);
    expect(done).not.toHaveBeenCalled();

    scheduler.setTimeScale(2);
    scheduler.tick(300); // 300 * 2 = 600ms -> hits 1000ms total
    expect(done).toHaveBeenCalledTimes(1);

    const settled = vi.fn();
    scheduler.schedule('t2', 5000, settled);
    scheduler.settle('t2');
    expect(settled).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  test('WAIT_PERFORM suspends VM until perform completes or is skipped when canSkip=true', () => {
    const h = createTestHarness();
    h.activePerforms.add('battleMove');
    const json: ICompiledSceneJSON = {
      sceneId: 'wait_test',
      sceneName: 'wait_test.txt',
      sceneUrl: './game/scene/wait_test.txt',
      labelMap: {},
      constPool: ['battleMove'],
      assets: [],
      subScenes: [],
      instructions: [
        [OpCode.WAIT_PERFORM, InstrFlags.CAN_SKIP, { waitTargetIdx: 0, canSkip: true }],
      ],
    };
    h.vm.loadScene(decodeCompiledScene(json, []), 0);
    expect(h.vm.stepForward()).toBe('suspended_perform');
    expect(h.vm.state).toBe('SUSPENDED_PERFORM');
    expect(h.vm.canSkipSuspendedPerform()).toBe(true);

    // Skipping settles perform and returns to IDLE
    expect(h.vm.skipSuspendedPerform()).toBe(true);
    expect(h.vm.state).toBe('IDLE');
    expect(h.activePerforms.has('battleMove')).toBe(false);
  });

  test('blockingInput overlay plugin suspends to SUSPENDED_INPUT and resumes with setVars & jumpLabel', () => {
    let savedResume: ((payload?: any) => void) | null = null;
    const hotspotPlugin: WebGALPlugin = {
      name: 'hotspot',
      commands: {
        showMap: {
          blockingInput: true,
          execute(_args, ctx) {
            savedResume = ctx.resume;
          },
        },
      },
    };
    const h = createTestHarness([hotspotPlugin]);
    const json: ICompiledSceneJSON = {
      sceneId: 'map_scene',
      sceneName: 'map_scene.txt',
      sceneUrl: './game/scene/map_scene.txt',
      labelMap: { town: 1 },
      constPool: ['showMap', 'say'],
      assets: [],
      subScenes: [],
      instructions: [
        [OpCode.CALL_CMD, InstrFlags.BLOCKING_INPUT, { cmd: 0 }],
        [OpCode.CALL_CMD, InstrFlags.NONE, { cmd: 1, staticArgs: { content: 'Entered town' } }],
      ],
    };
    h.vm.loadScene(decodeCompiledScene(json, []), 0);
    expect(h.vm.stepForward()).toBe('suspended_input');
    expect(h.vm.state).toBe('SUSPENDED_INPUT');

    // Resume via overlay UI callback
    savedResume!({ setVars: { location: 'town' }, jumpLabel: 'town' });
    expect(h.vm.state).toBe('IDLE');
    expect(h.evalCtx.get('location')).toBe('town');
    expect(h.vm.pc).toBe(1);
    expect(h.getResumedCount()).toBe(1);
  });

  test('plugin stateSlice serializes and falls back to initialState() for legacy saves', () => {
    const p1: WebGALPlugin<{ count: number }> = {
      name: 'p1',
      stateSlice: { key: 'p1', initialState: () => ({ count: 0 }) },
    };
    const p2: WebGALPlugin<{ unlocked: boolean }> = {
      name: 'p2',
      stateSlice: { key: 'p2', initialState: () => ({ unlocked: false }) },
    };
    const h = createTestHarness([p1, p2]);
    h.pluginHost.setSliceState('p1', { count: 7 });
    h.pluginHost.setSliceState('p2', { unlocked: true });

    const snap = h.pluginHost.serializeSlices();
    expect(snap).toEqual({ p1: { count: 7 }, p2: { unlocked: true } });

    // Simulate loading a legacy save missing `p2`
    h.pluginHost.deserializeSlices({ p1: { count: 3 } });
    expect(h.pluginHost.getSliceState('p1')).toEqual({ count: 3 });
    expect(h.pluginHost.getSliceState('p2')).toEqual({ unlocked: false });
  });

  test('transitionToWaitingIO guards concurrent loads via ioToken preemption', async () => {
    const h = createTestHarness();
    let resolveFirst!: () => void;
    let resolveSecond!: () => void;

    const p1 = h.vm.transitionToWaitingIO(async (isLatest) => {
      await new Promise<void>((r) => {
        resolveFirst = r;
      });
      return isLatest() ? 'first' : 'stale';
    });
    expect(h.vm.state).toBe('WAITING_IO');
    expect(h.vm.stepForward()).toBe('waiting_io');

    const p2 = h.vm.transitionToWaitingIO(async (isLatest) => {
      await new Promise<void>((r) => {
        resolveSecond = r;
      });
      return isLatest() ? 'second' : 'stale';
    });

    // Resolve older promise FIRST — must be discarded
    resolveFirst();
    const r1 = await p1;
    expect(r1.applied).toBe(false);
    expect(h.vm.state).toBe('WAITING_IO'); // still waiting for p2!

    resolveSecond();
    const r2 = await p2;
    expect(r2).toEqual({ applied: true, value: 'second' });
    expect(h.vm.state).toBe('IDLE');
  });

  test('resolveAnchorToPc restores exact target even when PC shifts', () => {
    const json: ICompiledSceneJSON = {
      sceneId: 's',
      sceneName: 's.txt',
      sceneUrl: './game/scene/s.txt',
      labelMap: { ch1: 0 },
      checkpointMap: { cp_key: 2 },
      constPool: ['say'],
      assets: [],
      subScenes: [],
      instructions: [
        [OpCode.NOP, InstrFlags.NONE, null],
        [OpCode.NOP, InstrFlags.NONE, null],
        [OpCode.CALL_CMD, InstrFlags.NONE, { cmd: 0, sayOrdinal: 5, checkpointId: 'cp_key' }],
      ],
    };
    const scene = decodeCompiledScene(json, []);
    expect(resolveAnchorToPc(scene, { sceneId: 's', checkpointId: 'cp_key' })).toBe(2);
    expect(resolveAnchorToPc(scene, { sceneId: 's', sayOrdinal: 5 })).toBe(2);
  });
});
