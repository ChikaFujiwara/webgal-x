/**
 * Zero-dependency interfaces and no-op defaults for optional built-in WebGAL subsystems.
 * Actual implementations live in `src/plugins/*` and are attached when explicitly loaded.
 */
import type { IScene, ISentence } from '@/Core/controller/scene/sceneInterface';
import type { IFigurePosition } from '@/Core/Modules/stage/stageInterface';
import type { LoadDependency, PreparedResource } from '@/Core/controller/stage/pixi/assets/resourceTypes';

/** 眨眼参数，毫秒 */
export interface BlinkParam {
  blinkInterval: number;
  blinkIntervalRandom: number;
  closingDuration: number;
  closedDuration: number;
  openingDuration: number;
}

export const baseBlinkParam: BlinkParam = {
  blinkInterval: 24 * 60 * 60 * 1000,
  blinkIntervalRandom: 1000,
  closingDuration: 100,
  closedDuration: 50,
  openingDuration: 150,
};

export interface FocusParam {
  x: number;
  y: number;
  instant: boolean;
}

export const baseFocusParam: FocusParam = {
  x: 0,
  y: 0,
  instant: false,
};

export type TitleButtonKey = 'start' | 'continue' | 'options' | 'load' | 'extra' | 'exit';

export interface IFlowchartService {
  init(gameKey: string, enabled: boolean): Promise<void>;
  getEventName(): string;
  getVisibleFlowcharts(): any[];
  isUnlocked(flowchartId: string, nodeId: string): boolean;
  loadSnapshot(flowchartId: string, nodeId: string): Promise<any>;
  waitForCurrentSceneDialog(): void;
  requestUnlockCurrentScene(): void;
  unlockPendingCurrentScene(): void;
  exportProgress(): Promise<{ unlocked: string[]; snapshots: Record<string, any> }>;
  importProgress(progress: { unlocked: string[]; snapshots: Record<string, any> }): Promise<void>;
  clearProgress(): void;
  getSceneMeta(sceneNameOrUrl: string): { title?: string; summary?: string } | null;
}

export function createNoopFlowchartService(): IFlowchartService {
  return {
    init: async () => {},
    getEventName: () => 'webgal-flowchart-updated',
    getVisibleFlowcharts: () => [],
    isUnlocked: () => false,
    loadSnapshot: async () => null,
    waitForCurrentSceneDialog: () => {},
    requestUnlockCurrentScene: () => {},
    unlockPendingCurrentScene: () => {},
    exportProgress: async () => ({ unlocked: [], snapshots: {} }),
    importProgress: async () => {},
    clearProgress: () => {},
    getSceneMeta: () => null,
  };
}

export interface IGalleryService {
  pendingOpenTab?: 'cg' | 'bgm' | 'scene';
  init(gameKey: string): Promise<void>;
  getEventName(): string;
  hasGallery(): boolean;
  getData(): any;
  syncFromProgress(): Promise<void>;
  recordCgUnlock(url: string): void;
  recordBgmUnlock(url: string): void;
  bgmUrl(file: string): string;
  exitSceneReplay(): void;
  shouldStopReplayBeforeSentence(sceneName: string, sentenceId: number, sentence: ISentence): boolean;
  getSceneMeta(
    sceneNameOrUrl: string,
    entrySentenceId: number,
    sentenceList: ISentence[],
  ): { title?: string; summary?: string } | null;
}

export function createNoopGalleryService(): IGalleryService {
  return {
    init: async () => {},
    getEventName: () => 'webgal-gallery-updated',
    hasGallery: () => false,
    getData: () => null,
    syncFromProgress: async () => {},
    recordCgUnlock: () => {},
    recordBgmUnlock: () => {},
    bgmUrl: (file) => file,
    exitSceneReplay: () => {},
    shouldStopReplayBeforeSentence: () => false,
    getSceneMeta: () => null,
  };
}

export interface ITipsService {
  init(): Promise<void>;
  getEventName(): string;
  hasTips(): boolean;
  getTipForState(sceneName: string, sentenceId: number, showText: string, vocal: string): any;
}

export function createNoopTipsService(): ITipsService {
  return {
    init: async () => {},
    getEventName: () => 'webgal-tips-updated',
    hasTips: () => false,
    getTipForState: () => null,
  };
}

export interface ITitleFxService {
  init(gameKey: string): Promise<void>;
  getEventName(): string;
  hasTitleFx(): boolean;
  getData(): any;
  getLogos(): any[];
  pickRandomLogoPair(): any;
  getActiveOpening(): any;
  hasSeenIntro(): boolean;
  markIntroSeen(): void;
  hasSeenFirstLaunchScene(): boolean;
  markFirstLaunchSceneSeen(): void;
  playGreetVoice(overrideVoice?: string): void;
  playHoverVoice(key: TitleButtonKey): void;
  getEffectiveBgmVolume(): number;
}

export function createNoopTitleFxService(): ITitleFxService {
  return {
    init: async () => {},
    getEventName: () => 'webgal-title-fx-updated',
    hasTitleFx: () => false,
    getData: () => null,
    getLogos: () => [],
    pickRandomLogoPair: () => null,
    getActiveOpening: () => null,
    hasSeenIntro: () => true,
    markIntroSeen: () => {},
    hasSeenFirstLaunchScene: () => true,
    markFirstLaunchSceneSeen: () => {},
    playGreetVoice: () => {},
    playHoverVoice: () => {},
    getEffectiveBgmVolume: () => 0,
  };
}

export interface ISteamService {
  initialize(appId: string): Promise<boolean>;
  unlockAchievement(achievementId: string): Promise<boolean>;
}

export function createNoopSteamService(): ISteamService {
  return {
    initialize: async () => false,
    unlockAchievement: async () => false,
  };
}

export interface ILive2DService {
  isAvailable: boolean;
  readonly ready: Promise<void>;
  Live2DModel: any;
  SoundManager: any;
  Config: any;
  legacyExpressionBlendMode: boolean;
  CubismMemoryReservedSize: number;
  createCubism2Texture?: (texture: any) => any;
  reserveCoreMemory?: (size: number) => void;
  addLive2dFigure?(pixiStage: any, key: string, jsonPath: string, pos: IFigurePosition): void;
  loadResources?(url: string, load: LoadDependency): Promise<PreparedResource>;
}

export function createNoopLive2DService(): ILive2DService {
  return {
    isAvailable: false,
    ready: Promise.resolve(),
    Live2DModel: undefined,
    SoundManager: undefined,
    Config: undefined,
    legacyExpressionBlendMode: false,
    CubismMemoryReservedSize: 32,
  };
}

/**
 * Live proxy delegate preserving the `import { Live2D } from '@/Core/WebGAL'` API
 * without importing `Live2DCore` or `pixi-live2d-display-webgal` in core.
 */
export function createLive2DDelegate(getter: () => ILive2DService): ILive2DService {
  return {
    get isAvailable() {
      return getter().isAvailable;
    },
    get ready() {
      return getter().ready;
    },
    get Live2DModel() {
      return getter().Live2DModel;
    },
    get SoundManager() {
      return getter().SoundManager;
    },
    get Config() {
      return getter().Config;
    },
    get legacyExpressionBlendMode() {
      return getter().legacyExpressionBlendMode;
    },
    set legacyExpressionBlendMode(value: boolean) {
      getter().legacyExpressionBlendMode = value;
    },
    get CubismMemoryReservedSize() {
      return getter().CubismMemoryReservedSize;
    },
    set CubismMemoryReservedSize(size: number) {
      getter().CubismMemoryReservedSize = size;
    },
    get createCubism2Texture() {
      return getter().createCubism2Texture;
    },
    get reserveCoreMemory() {
      return getter().reserveCoreMemory;
    },
    addLive2dFigure(pixiStage, key, jsonPath, pos) {
      getter().addLive2dFigure?.(pixiStage, key, jsonPath, pos);
    },
    loadResources(url, load) {
      const fn = getter().loadResources;
      return fn ? fn(url, load) : Promise.resolve({ value: undefined });
    },
  };
}

export interface ISpineService {
  isAvailable: boolean;
  addSpineFigure?(pixiStage: any, key: string, url: string, presetPosition?: IFigurePosition): Promise<void>;
  addSpineBg?(pixiStage: any, key: string, url: string): Promise<void>;
  loadResources?(url: string, load: LoadDependency): Promise<PreparedResource>;
}

export function createNoopSpineService(): ISpineService {
  return {
    isAvailable: false,
  };
}

export interface ICloudSyncService {
  isEnabled(): boolean;
  configureDefaults(cfg?: { endpoint?: string; token?: string }): void;
}

let pendingCloudSyncDefaults: { endpoint?: string; token?: string } | undefined;

export function setPendingCloudSyncDefaults(cfg?: { endpoint?: string; token?: string }): void {
  if (!cfg) return;
  pendingCloudSyncDefaults = {
    ...(pendingCloudSyncDefaults ?? {}),
    ...(cfg.endpoint !== undefined ? { endpoint: cfg.endpoint } : {}),
    ...(cfg.token !== undefined ? { token: cfg.token } : {}),
  };
}

export function getPendingCloudSyncDefaults(): { endpoint?: string; token?: string } | undefined {
  return pendingCloudSyncDefaults;
}
