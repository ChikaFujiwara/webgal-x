import type {
  IAppreciationManifestEntry,
  ICompiledGameConfig,
  ICompiledScene,
  ICompilerDiagnostic,
  IExternalTextEntry,
  IFlowchartGraph,
  IPersistAnchor,
  ISceneTextTable,
  VarScope,
} from '@webgal/compiler/ir';
import type {
  ICommandExecContext,
  IPluginCommandRuntime,
  IPluginPerformLike,
  IPluginRuntimeContext,
  IVMResumePayload,
  WebGALBuildPreset,
  WebGALBuildPresetShellDefaults,
  WebGALPlugin,
  WebGALPluginManifest,
  WebGALPreset,
} from '@webgal/compiler/plugin';
import type { FC } from 'react';

export interface WebGALCloudSyncDefaults {
  readonly endpoint?: string;
  readonly token?: string;
}

export interface WebGALGameConfig {
  readonly entryScene?: string;
  readonly presets?: readonly WebGALPreset[];
  readonly plugins?: readonly WebGALPlugin<any>[];
  readonly cloudSync?: WebGALCloudSyncDefaults;
  readonly textLocale?: string;
}

export interface IWebGALCompiledManifest {
  readonly entryScene: string;
  readonly gameConfig: ICompiledGameConfig;
  readonly sceneMetaList: ReadonlyArray<{ sceneId: string; sceneName: string; sceneUrl: string }>;
  readonly scenes: Readonly<Record<string, () => Promise<{ default: ICompiledScene }>>>;
  readonly loadMacros: () => Promise<{ loadCompiledMacros: () => Record<string, ICompiledScene> }>;
  readonly flowchartGraph: IFlowchartGraph;
  readonly appreciationAssets: readonly IAppreciationManifestEntry[];
  readonly unusedAssets: readonly string[];
  readonly textLocales?: readonly string[];
  readonly defaultTextLocale?: string;
  readonly textTableBaseUrl?: string;
  readonly diagnostics: {
    readonly errors: readonly ICompilerDiagnostic[];
    readonly warnings: readonly ICompilerDiagnostic[];
  };
}

export interface IMountWebGALOptions {
  readonly target?: string | Element | null;
  readonly manifest: IWebGALCompiledManifest;
  readonly gameConfig?: WebGALGameConfig;
  readonly presets?: readonly WebGALPreset[];
  readonly plugins?: readonly WebGALPlugin<any>[];
  readonly textLocale?: string;
}

export declare function mountWebGAL(options: IMountWebGALOptions): void;
export declare function defineWebGALGame(config: WebGALGameConfig): WebGALGameConfig;
export declare function defineWebGALPreset(preset: WebGALPreset): WebGALPreset;
export declare function flattenRuntimePresets(
  presets?: readonly WebGALPreset[],
  extraPlugins?: readonly WebGALPlugin<any>[],
): WebGALPlugin<any>[];
export declare function setCompiledManifest(manifest: IWebGALCompiledManifest): void;
export declare function getCompiledManifest(): IWebGALCompiledManifest;
export declare function setTextLocale(locale: string): Promise<void>;
export declare function configureDefaultCloudSync(cfg?: WebGALCloudSyncDefaults): void;

export declare const PluginSlot: FC<{ readonly name: string }>;

export declare const __INFO: {
  readonly version: string;
  readonly contributors: readonly unknown[];
};

export declare const WebGAL: Record<string, any>;

export type {
  WebGALPlugin,
  WebGALPluginManifest,
  WebGALPreset,
  WebGALBuildPreset,
  WebGALBuildPresetShellDefaults,
  ICommandExecContext,
  IPluginCommandRuntime,
  IPluginRuntimeContext,
  IVMResumePayload,
  IPluginPerformLike,
  ICompiledScene,
  IPersistAnchor,
  ISceneTextTable,
  IExternalTextEntry,
  VarScope,
};
