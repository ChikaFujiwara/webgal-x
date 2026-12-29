/**
 * Dual-entry WebGAL plugin contract.
 * - Build-time `/manifest` entry MUST have zero browser/DOM/Pixi/WASM dependencies.
 * - Runtime default entry runs in the browser and attaches to the Core VM.
 */
import type { IEvalContext, IStageQueryContext, VarScope } from './types.js';

export type PluginArgType = 'string' | 'number' | 'boolean' | 'expr' | 'asset';

export interface IPluginCommandSchema {
  readonly autoNext?: boolean;
  readonly blockingInput?: boolean;
  readonly argSchema?: Readonly<Record<string, PluginArgType>>;
  readonly contentAssetType?: 'background' | 'bgm' | 'figure' | 'vocal' | 'se' | 'video' | 'scene';
}

export interface WebGALPluginManifest {
  readonly name: string;
  readonly version?: string;
  readonly commands?: Readonly<Record<string, IPluginCommandSchema>>;
  /** Pure functions usable for compile-time static derivation and constant folding. */
  readonly pureExprFunctions?: Readonly<Record<string, (...args: any[]) => unknown>>;
}

export interface IVMResumePayload {
  readonly setVars?: Readonly<Record<string, unknown>>;
  readonly setVarScope?: VarScope;
  readonly jumpLabel?: string;
  readonly changeScene?: string;
}

export interface ICommandExecContext {
  readonly sceneId: string;
  readonly pc: number;
  readonly evalCtx: IEvalContext;
  readonly stage: IStageQueryContext;
  getVar(name: string): unknown;
  setVar(name: string, value: unknown, scope?: VarScope): void;
  getPluginState<T = unknown>(key: string): T | undefined;
  setPluginState<T = unknown>(key: string, updater: T | ((prev: T) => T)): void;
  /** Standard resume callback for commands declaring `blockingInput: true`. */
  resume(payload?: IVMResumePayload): void;
}

export interface IPluginPerformLike {
  readonly performName: string;
  readonly duration: number;
  readonly isHoldOn: boolean;
  startFunction: () => void;
  stopFunction: () => void;
  blockingNext: () => boolean;
  blockingAuto: () => boolean;
  blockingStateCalculation?: () => boolean;
  goNextWhenOver?: boolean;
  isOver?: boolean;
  isStarted?: boolean;
  skipNextCollect?: boolean;
}

export interface IPluginCommandRuntime {
  readonly autoNext?: boolean;
  readonly blockingInput?: boolean;
  readonly execute: (
    args: Record<string, unknown>,
    ctx: ICommandExecContext,
  ) => IPluginPerformLike | void;
}

export interface IRuntimeSceneParserProvider {
  parseScene(rawScene: string, sceneName: string, sceneUrl: string): unknown;
  parseConfig?(rawConfig: string): Array<{
    command: string;
    args: string[];
    options: Array<{ key: string; value: string | number | boolean }>;
  }>;
  compileSceneToIR?(rawScene: string, sceneName: string, sceneUrl: string): unknown;
}

export interface IPluginRuntimeContext<TState = unknown> {
  getState(): TState;
  setState(updater: TState | ((prev: TState) => TState)): void;
  getVar(name: string): unknown;
  setVar(name: string, value: unknown, scope?: VarScope): void;
  registerRuntimeParser(provider: IRuntimeSceneParserProvider): void;
  registerUISlot?(slot: string, id: string, renderer: unknown): void;
}

export interface WebGALPlugin<TState = unknown> {
  readonly name: string;
  readonly version?: string;
  readonly commands?: Readonly<Record<string, IPluginCommandRuntime>>;
  readonly exprFunctions?: Readonly<Record<string, (...args: any[]) => unknown>>;
  readonly uiSlots?: Readonly<Record<string, unknown>>;
  readonly stateSlice?: {
    readonly key: string;
    readonly initialState: () => TState;
    readonly serialize?: (state: TState) => unknown;
    readonly deserialize?: (raw: unknown) => TState;
  };
  setup?(ctx: IPluginRuntimeContext<TState>): void | Promise<void>;
  onGameInfoLoaded?(
    gameConfig: Readonly<Record<string, unknown>>,
    ctx: IPluginRuntimeContext<TState>,
  ): void | Promise<void>;
  onBeforeForward?(ctx: IPluginRuntimeContext<TState>): void;
  onStageCommit?(stage: unknown): void;
  dispose?(): void;
}

export interface WebGALBuildPresetShellDefaults {
  readonly live2d?: boolean;
}

export interface WebGALBuildPreset {
  readonly name: string;
  readonly version?: string;
  readonly manifests: readonly WebGALPluginManifest[];
  readonly presets?: readonly WebGALBuildPreset[];
  readonly shell?: WebGALBuildPresetShellDefaults;
}

export function defineWebGALBuildPreset(preset: WebGALBuildPreset): WebGALBuildPreset {
  return preset;
}

/**
 * Recursively flattens build-time presets and extra manifests.
 * Deduplicates manifests by `name` (last wins) and merges `shell` defaults.
 * Automatically sets `shell.live2d = true` if `@webgal/plugin-live2d` is present
 * and `shell.live2d` was not explicitly set to `false`.
 */
export function resolveBuildPresets(
  presets: readonly WebGALBuildPreset[] = [],
  extraManifests: readonly WebGALPluginManifest[] = [],
): { manifests: WebGALPluginManifest[]; shell: WebGALBuildPresetShellDefaults } {
  const manifestMap = new Map<string, WebGALPluginManifest>();
  let explicitLive2d: boolean | undefined;

  const visitPreset = (preset: WebGALBuildPreset) => {
    if (preset.presets) {
      for (const child of preset.presets) {
        visitPreset(child);
      }
    }
    for (const m of preset.manifests) {
      manifestMap.set(m.name, m);
    }
    if (preset.shell?.live2d !== undefined) {
      explicitLive2d = preset.shell.live2d;
    }
  };

  for (const p of presets) {
    visitPreset(p);
  }
  for (const m of extraManifests) {
    manifestMap.set(m.name, m);
  }

  const manifests = Array.from(manifestMap.values());
  const hasLive2dManifest = manifests.some((m) => m.name === '@webgal/plugin-live2d');
  const shell: WebGALBuildPresetShellDefaults = {
    ...(explicitLive2d !== undefined
      ? { live2d: explicitLive2d }
      : hasLive2dManifest
        ? { live2d: true }
        : {}),
  };

  return { manifests, shell };
}

export interface WebGALPreset {
  readonly name: string;
  readonly version?: string;
  readonly plugins: readonly WebGALPlugin<any>[];
  readonly presets?: readonly WebGALPreset[];
}

export function defineWebGALPreset(preset: WebGALPreset): WebGALPreset {
  return preset;
}

/**
 * Recursively flattens runtime presets and extra plugins.
 * Deduplicates by `plugin.name` (last wins so users can override a preset plugin's config).
 */
export function flattenRuntimePresets(
  presets: readonly WebGALPreset[] = [],
  extraPlugins: readonly WebGALPlugin<any>[] = [],
): WebGALPlugin<any>[] {
  const pluginMap = new Map<string, WebGALPlugin<any>>();

  const visitPreset = (preset: WebGALPreset) => {
    if (preset.presets) {
      for (const child of preset.presets) {
        visitPreset(child);
      }
    }
    for (const p of preset.plugins) {
      pluginMap.set(p.name, p);
    }
  };

  for (const p of presets) {
    visitPreset(p);
  }
  for (const p of extraPlugins) {
    pluginMap.set(p.name, p);
  }

  return Array.from(pluginMap.values());
}
