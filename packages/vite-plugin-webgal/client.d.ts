declare module 'virtual:webgal-manifest' {
  import type {
    IAppreciationManifestEntry,
    ICompiledGameConfig,
    ICompiledScene,
    ICompilerDiagnostic,
    IFlowchartGraph,
  } from '@webgal/compiler/ir';

  export const entryScene: string;
  export const gameConfig: ICompiledGameConfig;
  export const sceneMetaList: ReadonlyArray<{ sceneId: string; sceneName: string; sceneUrl: string }>;
  export const scenes: Readonly<Record<string, () => Promise<{ default: ICompiledScene }>>>;
  export const loadMacros: () => Promise<{ loadCompiledMacros: () => Record<string, ICompiledScene> }>;
  export const flowchartGraph: IFlowchartGraph;
  export const appreciationAssets: readonly IAppreciationManifestEntry[];
  export const unusedAssets: readonly string[];
  export const textLocales: readonly string[];
  export const defaultTextLocale: string;
  export const textTableBaseUrl: string;
  export const diagnostics: {
    readonly errors: readonly ICompilerDiagnostic[];
    readonly warnings: readonly ICompilerDiagnostic[];
  };
}
