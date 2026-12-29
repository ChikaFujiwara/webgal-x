import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  decodeCompiledScene,
  InstrFlags,
  OpCode,
  type ICompiledScene,
  type ICompiledSceneJSON,
  type IPersistAnchor,
} from '@webgal/compiler/ir';
import type { IStageState } from '@/Core/Modules/stage/stageInterface';
import { commandType, type IScene, type ISentence } from '@/Core/controller/scene/sceneInterface';

const createEmptyStage = (): IStageState => ({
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
  currentDialogKey: 'init',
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

const state = {
  userData: {
    readHistory: {} as Record<string, string>,
    globalGameVar: {} as Record<string, unknown>,
    optionData: { skipAll: false },
  },
  guiState: {
    showTitle: false,
    showMenuPanel: false,
    showBacklog: false,
    showExtra: false,
    isInReplayMode: false,
  },
  stageState: createEmptyStage(),
  dialogCounter: 0,
  setStorage: vi.fn(),
  commitForward: vi.fn(),
  forward: vi.fn(() => true),
  nextSentence: vi.fn(),
  stopAuto: vi.fn(),
  emitToast: vi.fn(),
  performController: {
    hasBlockingNextPerform: vi.fn(() => false),
    settleNonHoldPerforms: vi.fn(),
    hasPendingBlockingStateCalculationPerform: vi.fn(() => false),
  },
  webgal: null as any,
};

let ReadHistoryManager: typeof import('@/Core/Modules/readHistory').ReadHistoryManager;
let setDebugTextReadMode: typeof import('@/Core/Modules/readHistory').setDebugTextReadMode;
let skipReadSegment: typeof import('@/Core/controller/gamePlay/fastSkip').skipReadSegment;
let SceneManager: typeof import('@/Core/Modules/scene').SceneManager;
let WebGALVM: typeof import('@/Core/vm/vm').WebGALVM;

beforeAll(async () => {
  vi.resetModules();

  vi.doMock('@/UI/BottomControlPanel/bottomControlPanel.module.scss', () => ({
    default: { button_on: 'button_on', singleButton: 'singleButton' },
  }));

  vi.doMock('@/Core/controller/storage/storageController', () => ({
    setStorage: (...args: any[]) => state.setStorage(...args),
  }));

  vi.doMock('@/store/userDataReducer', () => ({
    setReadHistory: (payload: { key: string; value: string }) => ({
      type: 'userData/setReadHistory',
      payload,
    }),
  }));

  vi.doMock('@/store/store', () => ({
    webgalStore: {
      getState: () => ({
        userData: state.userData,
        GUI: state.guiState,
      }),
      dispatch: (action: { type: string; payload?: { key: string; value: string } }) => {
        if (action.type === 'userData/setReadHistory' && action.payload) {
          state.userData.readHistory[action.payload.key] = action.payload.value;
        }
      },
    },
  }));

  vi.doMock('@/Core/Modules/stage/stageStateManager', () => ({
    stageStateManager: {
      getCalculationStageState: () => state.stageState,
      setStage: (key: keyof IStageState, value: unknown) => {
        (state.stageState as any)[key] = value;
      },
      setStageAndCommit: (key: keyof IStageState, value: unknown) => {
        (state.stageState as any)[key] = value;
      },
      commit: vi.fn(),
      applyCommittedPixiEffects: vi.fn(),
    },
  }));

  vi.doMock('@/Core/controller/gamePlay/autoPlay', () => ({
    stopAuto: (...args: any[]) => state.stopAuto(...args),
  }));

  vi.doMock('@/Core/controller/gamePlay/nextSentence', () => ({
    forward: (...args: any[]) => state.forward(...args),
    commitForward: (...args: any[]) => state.commitForward(...args),
    nextSentence: (...args: any[]) => state.nextSentence(...args),
  }));

  vi.doMock('@/Core/WebGAL', () => ({
    WebGAL: new Proxy(
      {},
      {
        get(_target, prop) {
          return state.webgal?.[prop];
        },
      },
    ),
  }));

  ({ ReadHistoryManager, setDebugTextReadMode } = await import('@/Core/Modules/readHistory'));
  ({ skipReadSegment } = await import('@/Core/controller/gamePlay/fastSkip'));
  ({ SceneManager } = await import('@/Core/Modules/scene'));
  ({ WebGALVM } = await import('@/Core/vm/vm'));
});

function makeBitsetBase64(indices: number[], byteLen = 8): string {
  const bytes = new Uint8Array(byteLen);
  for (const idx of indices) {
    bytes[idx >> 3] |= 1 << (idx & 7);
  }
  return Buffer.from(bytes).toString('base64');
}

function makeSentence(command: commandType, content = ''): ISentence {
  return {
    command,
    commandRaw: '',
    content,
    args: [],
    sentenceAssets: [],
    subScene: [],
    inlineComment: '',
    isLineBreakHolder: false,
  };
}

function compileAndBridge(json: ICompiledSceneJSON): { compiled: ICompiledScene; scene: IScene } {
  const compiled = decodeCompiledScene(json, []);
  const sentenceList = compiled.instructions.map((instr) => {
    const cmdName = instr.cmdName ?? (instr.op === OpCode.SET_VAR ? 'setVar' : instr.op === OpCode.IF ? 'if' : 'say');
    const cmd =
      cmdName === 'choose'
        ? commandType.choose
        : cmdName === 'changeScene'
          ? commandType.changeScene
          : cmdName === 'changeBg'
            ? commandType.changeBg
            : cmdName === 'wait'
              ? commandType.wait
              : cmdName === 'end'
                ? commandType.end
                : cmdName === 'video'
                  ? commandType.video
                  : cmdName === 'getUserInput'
                    ? commandType.getUserInput
                    : commandType.say;
    return makeSentence(cmd, typeof instr.staticArgs?.content === 'string' ? instr.staticArgs.content : '');
  });
  return {
    compiled,
    scene: {
      sceneName: compiled.sceneName,
      sceneUrl: compiled.sceneUrl,
      sentenceList,
      assetsList: [],
      subSceneList: [],
    },
  };
}

function setupHarness(json: ICompiledSceneJSON, startPc = 0) {
  const sceneManager = new SceneManager();
  const readHistoryManager = new ReadHistoryManager(sceneManager);
  const vm = new WebGALVM();
  const { compiled, scene } = compileAndBridge(json);

  sceneManager.sceneData.currentScene = scene;
  sceneManager.sceneData.currentSentenceId = startPc;
  vm.bindHost({
    getPluginHost: () =>
      ({
        getCommand: () => undefined,
        emitBeforeForward: () => {},
      }) as any,
    getEvalContext: () => ({ get: () => undefined, str: () => '' }) as any,
    getStageQuery: () => ({}) as any,
    getVar: () => undefined,
    setVar: () => {},
    getLocals: () => ({}),
    setLocals: () => {},
    onSyncPc: (pc) => {
      sceneManager.sceneData.currentSentenceId = pc;
    },
    onLockSceneWriteSync: (locked) => {
      sceneManager.lockSceneWrite = locked;
    },
    onCheckRead: (anchor: IPersistAnchor) => {
      readHistoryManager.checkIsRead(anchor);
    },
    executeBuiltinCommand: (cmdName, args) => {
      if (cmdName === 'say') {
        const text = String(args.content ?? '');
        state.stageState.showText = text;
        state.stageState.currentDialogSegments = [text];
        state.stageState.currentDialogKey = `dlg_${++state.dialogCounter}`;
      } else if (cmdName === 'choose') {
        state.performController.hasPendingBlockingStateCalculationPerform.mockReturnValue(true);
        return { pause: true };
      } else if (cmdName === 'changeScene') {
        sceneManager.lockSceneWrite = true;
        vm.setState('WAITING_IO');
        return { pause: true };
      }
      return {};
    },
    onWaitPerform: () => false,
    onSceneChange: () => {},
  });
  vm.loadScene(compiled, startPc);

  state.forward.mockImplementation(() => {
    if (vm.isBlocked() || sceneManager.lockSceneWrite) return false;
    vm.stepForward();
    return true;
  });

  state.webgal = {
    gameplay: {
      isFast: false,
      fastInterval: null,
      performController: state.performController,
    },
    sceneManager,
    readHistoryManager,
    vm,
    sceneMetaManager: {
      resolveForScene: () => null,
    },
  };

  return { sceneManager, readHistoryManager, vm, compiled, scene };
}

describe('AOT ReadHistoryManager & skipReadSegment', () => {
  beforeEach(() => {
    state.userData.readHistory = {};
    state.userData.optionData.skipAll = false;
    state.guiState.showTitle = false;
    state.guiState.showMenuPanel = false;
    state.guiState.showBacklog = false;
    state.guiState.showExtra = false;
    state.guiState.isInReplayMode = false;
    state.stageState = createEmptyStage();
    state.dialogCounter = 0;
    state.setStorage.mockClear();
    state.commitForward.mockClear();
    state.forward.mockClear();
    state.emitToast.mockClear();
    state.performController.hasBlockingNextPerform.mockReturnValue(false);
    state.performController.settleNonHoldPerforms.mockClear();
    state.performController.hasPendingBlockingStateCalculationPerform.mockReturnValue(false);
    setDebugTextReadMode(null);

    if (typeof (globalThis as any).CustomEvent === 'undefined') {
      (globalThis as any).CustomEvent = class CustomEvent<T = unknown> {
        public type: string;
        public detail?: T;
        constructor(type: string, init?: { detail?: T }) {
          this.type = type;
          this.detail = init?.detail;
        }
      };
    }
    (globalThis as any).window = {
      dispatchEvent: state.emitToast,
    };
  });

  afterEach(() => {
    setDebugTextReadMode(null);
    delete (globalThis as any).window;
  });

  test('checkIsRead uses ::say for say anchors and preserves isRead on non-say AOT anchors', () => {
    state.userData.readHistory['tos00010::say'] = makeBitsetBase64([0]);
    state.userData.readHistory['tos00010.bgi'] = makeBitsetBase64([]); // shifted/missing wait bit

    const { readHistoryManager } = setupHarness({
      sceneId: 'tos00010',
      sceneName: 'tos00010.bgi',
      sceneUrl: './game/scene/tos00010.txt',
      labelMap: {},
      constPool: [],
      instructions: [],
      assets: [],
      subScenes: [],
    });

    readHistoryManager.checkIsRead({ sceneId: 'tos00010', sayOrdinal: 0, legacySentenceId: 22 });
    expect(state.stageState.isRead).toBe(true);

    // Non-say AOT anchor (wait/changeScene) with unset legacy bit must NOT flip isRead to false
    readHistoryManager.checkIsRead({ sceneId: 'tos00010', legacySentenceId: 695 });
    expect(state.stageState.isRead).toBe(true);

    // Unread say anchor MUST flip isRead to false and record it under tos00010::say
    readHistoryManager.checkIsRead({ sceneId: 'tos00010', sayOrdinal: 1, legacySentenceId: 23 });
    expect(state.stageState.isRead).toBe(false);
    expect(readHistoryManager.isSayRead('tos00010', 1)).toBe(true);
    expect(readHistoryManager.isSentenceRead('tos00010.bgi', 23)).toBe(false);
  });

  test('isCompiledInstructionRead checks sayOrdinal for say and returns true for non-say ops', () => {
    state.userData.readHistory['tos00010::say'] = makeBitsetBase64([0]);
    // Set legacy bit at pc=1 (unread say) and leave pc=0 (read say) unset to prove sayOrdinal wins
    state.userData.readHistory['tos00010.bgi'] = makeBitsetBase64([1]);

    const { readHistoryManager, compiled } = setupHarness({
      sceneId: 'tos00010',
      sceneName: 'tos00010.bgi',
      sceneUrl: './game/scene/tos00010.txt',
      labelMap: {},
      constPool: ['say', 'wait', 'changeBg'],
      instructions: [
        [OpCode.CALL_CMD, 0, { cmd: 0, sayOrdinal: 0, staticArgs: { content: 'read' } }],
        [OpCode.CALL_CMD, 0, { cmd: 0, sayOrdinal: 1, staticArgs: { content: 'unread' } }],
        [OpCode.CALL_CMD, 0, { cmd: 1, staticArgs: { content: '50' } }],
        [OpCode.CALL_CMD, InstrFlags.AUTO_NEXT, { cmd: 2, staticArgs: { content: 'bg.webp' } }],
        [OpCode.SET_VAR, 0, { varKey: 'x', staticArgs: { value: 1 } }],
        [OpCode.IF, 0, { staticArgs: { cond: true }, blockEnd: 5 }],
      ],
      assets: [],
      subScenes: [],
    });

    expect(readHistoryManager.isCompiledInstructionRead(compiled, 0)).toBe(true);
    expect(readHistoryManager.isCompiledInstructionRead(compiled, 1)).toBe(false);
    expect(readHistoryManager.isCompiledInstructionRead(compiled, 2)).toBe(true);
    expect(readHistoryManager.isCompiledInstructionRead(compiled, 3)).toBe(true);
    expect(readHistoryManager.isCompiledInstructionRead(compiled, 4)).toBe(true);
    expect(readHistoryManager.isCompiledInstructionRead(compiled, 5)).toBe(true);
  });

  test('skipReadSegment skips read say + shifted wait and stops at choose when ::say is set', () => {
    state.userData.readHistory['tos00010::say'] = makeBitsetBase64([0, 1]);
    state.userData.readHistory['tos00010.bgi'] = makeBitsetBase64([]); // no bits set in legacy key
    state.stageState.isRead = true;

    const { sceneManager } = setupHarness(
      {
        sceneId: 'tos00010',
        sceneName: 'tos00010.bgi',
        sceneUrl: './game/scene/tos00010.txt',
        labelMap: {},
        constPool: ['say', 'wait', 'choose'],
        instructions: [
          [OpCode.CALL_CMD, 0, { cmd: 0, sayOrdinal: 0, staticArgs: { content: 'line 1' } }],
          [OpCode.CALL_CMD, 0, { cmd: 1, staticArgs: { content: '50' } }],
          [OpCode.CALL_CMD, 0, { cmd: 0, sayOrdinal: 1, staticArgs: { content: 'line 2' } }],
          [OpCode.CALL_CMD, 0, { cmd: 2, staticArgs: {} }],
        ],
        assets: [],
        subScenes: [],
      },
      0,
    );

    const res = skipReadSegment();
    expect(res.reason).toBe('choice');
    expect(res.skipped).toBe(3);
    expect(sceneManager.sceneData.currentSentenceId).toBe(4);
    expect(state.commitForward).toHaveBeenCalledTimes(1);
  });

  test('skipReadSegment returns already_unread when entry leads directly to an unread say', () => {
    state.userData.readHistory['tos00010::say'] = makeBitsetBase64([0]);
    state.userData.readHistory['tos00010.bgi'] = makeBitsetBase64([1, 2]);
    state.stageState.isRead = true;

    const { sceneManager } = setupHarness(
      {
        sceneId: 'tos00010',
        sceneName: 'tos00010.bgi',
        sceneUrl: './game/scene/tos00010.txt',
        labelMap: {},
        constPool: ['say', 'changeBg', 'wait'],
        instructions: [
          [OpCode.CALL_CMD, 0, { cmd: 0, sayOrdinal: 0, staticArgs: { content: 'read' } }],
          [OpCode.CALL_CMD, InstrFlags.AUTO_NEXT, { cmd: 1, staticArgs: { content: 'bg.webp' } }],
          [OpCode.CALL_CMD, 0, { cmd: 2, staticArgs: { content: '50' } }],
          [OpCode.CALL_CMD, 0, { cmd: 0, sayOrdinal: 1, staticArgs: { content: 'unread' } }],
        ],
        assets: [],
        subScenes: [],
      },
      1,
    );

    const res = skipReadSegment();
    expect(res).toEqual({ skipped: 0, reason: 'already_unread' });
    expect(sceneManager.sceneData.currentSentenceId).toBe(1);
    expect(state.forward).not.toHaveBeenCalled();
  });

  test('skipReadSegment stops on unread say reached via AUTO_NEXT changeBg without skipping past it', () => {
    state.userData.readHistory['tos00010::say'] = makeBitsetBase64([0]);
    state.userData.readHistory['tos00010.bgi'] = makeBitsetBase64([]);
    state.stageState.isRead = true;

    const { sceneManager } = setupHarness(
      {
        sceneId: 'tos00010',
        sceneName: 'tos00010.bgi',
        sceneUrl: './game/scene/tos00010.txt',
        labelMap: {},
        constPool: ['say', 'changeBg'],
        instructions: [
          [OpCode.CALL_CMD, 0, { cmd: 0, sayOrdinal: 0, staticArgs: { content: 'read 0' } }],
          [OpCode.CALL_CMD, InstrFlags.AUTO_NEXT, { cmd: 1, staticArgs: { content: 'bg.webp' } }],
          [OpCode.CALL_CMD, 0, { cmd: 0, sayOrdinal: 1, staticArgs: { content: 'unread 1' } }],
          [OpCode.CALL_CMD, 0, { cmd: 0, sayOrdinal: 2, staticArgs: { content: 'unread 2' } }],
        ],
        assets: [],
        subScenes: [],
      },
      0,
    );

    const res = skipReadSegment();
    expect(res.reason).toBe('unread');
    expect(res.skipped).toBe(1);
    expect(state.stageState.showText).toBe('unread 1');
    expect(sceneManager.sceneData.currentSentenceId).toBe(3);
  });

  test('skipReadSegment stops at changeScene with scene_end without cross-scene skipping', () => {
    state.userData.readHistory['tos00010::say'] = makeBitsetBase64([0]);
    state.userData.readHistory['tos00010.bgi'] = makeBitsetBase64([]);
    state.stageState.isRead = true;

    const { sceneManager } = setupHarness(
      {
        sceneId: 'tos00010',
        sceneName: 'tos00010.bgi',
        sceneUrl: './game/scene/tos00010.txt',
        labelMap: {},
        constPool: ['say', 'changeScene'],
        instructions: [
          [OpCode.CALL_CMD, 0, { cmd: 0, sayOrdinal: 0, staticArgs: { content: 'last line' } }],
          [OpCode.CALL_CMD, 0, { cmd: 1, staticArgs: { content: './game/scene/tos00020.txt' } }],
        ],
        assets: [],
        subScenes: ['./game/scene/tos00020.txt'],
      },
      0,
    );

    const res = skipReadSegment();
    expect(res.reason).toBe('scene_end');
    expect(res.skipped).toBe(2);
    expect(sceneManager.lockSceneWrite).toBe(true);
    expect(state.commitForward).not.toHaveBeenCalled();
  });
});
