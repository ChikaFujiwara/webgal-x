/**
 * AOT-first scene loader backed by `virtual:webgal-manifest`.
 * Zero runtime parser dependency in static release mode; falls back to
 * `@webgal/plugin-runtime-parser` ONLY when explicitly registered.
 */
import type {
  IAppreciationManifestEntry,
  ICompiledGameConfig,
  ICompiledScene,
  ICompiledSceneJSON,
  ICompilerDiagnostic,
  IFlowchartGraph,
  IPersistAnchor,
} from '@webgal/compiler/ir';
import { InstrFlags, OpCode, resolveAnchorToPc } from '@webgal/compiler/ir';
import { commandType, IAsset, IScene, ISentence } from './sceneInterface';
import { sceneFetcher } from './sceneFetcher';
import { getCommandTypeByName } from '@/Core/parser/commandRegistry';
import { WebGAL } from '@/Core/WebGAL';
import { logger } from '@/Core/util/logger';
import { fileType } from '@/Core/util/gameAssetsAccess/assetSetter';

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

const EMPTY_MANIFEST: IWebGALCompiledManifest = {
  entryScene: 'start',
  gameConfig: { items: [], map: {} },
  sceneMetaList: [],
  scenes: {},
  loadMacros: async () => ({ loadCompiledMacros: () => ({}) }),
  flowchartGraph: { nodes: [], edges: [], unreachable: [] },
  appreciationAssets: [],
  unusedAssets: [],
  diagnostics: { errors: [], warnings: [] },
};

const compiledSceneCache = new Map<string, ICompiledScene>();
let macrosLoadedPromise: Promise<void> | null = null;
let activeManifest: IWebGALCompiledManifest = EMPTY_MANIFEST;

export function setCompiledManifest(manifest: IWebGALCompiledManifest): void {
  activeManifest = manifest;
  compiledSceneCache.clear();
  macrosLoadedPromise = null;
  WebGAL.textTableManager.configure({
    locales: manifest.textLocales,
    defaultLocale: manifest.defaultTextLocale,
    baseUrl: manifest.textTableBaseUrl,
  });
}

export function normalizeSceneIdFromUrl(sceneNameOrUrl: string): string {
  return sceneNameOrUrl
    .replace(/\\/g, '/')
    .trim()
    .replace(/^\.\/game\/scene\//, '')
    .replace(/^game\/scene\//, '')
    .replace(/\.txt$/i, '');
}

function mapAssetType(typeStr: string): fileType {
  switch (typeStr) {
    case 'background':
      return fileType.background;
    case 'bgm':
      return fileType.bgm;
    case 'figure':
      return fileType.figure;
    case 'vocal':
      return fileType.vocal;
    case 'video':
      return fileType.video;
    case 'scene':
      return fileType.scene;
    default:
      return fileType.tex;
  }
}

/**
 * Convert an `ICompiledScene` into a lightweight `IScene` bridge so existing
 * UI/stage/prefetcher modules can inspect assets, subScenes, and sentence length.
 */
export function buildLegacySceneBridge(compiled: ICompiledScene): IScene {
  const assetsList: IAsset[] = compiled.assets.map((a) => ({
    name: a.name,
    url: a.url,
    type: mapAssetType(a.type),
    lineNumber: a.lineNumber ?? 0,
  }));

  const sentenceList: ISentence[] = compiled.instructions.map((instr) => {
    const cmdName = instr.cmdName ?? (instr.op === OpCode.SET_VAR ? 'setVar' : instr.op === OpCode.WAIT_PERFORM ? 'wait' : 'say');
    const cmd = getCommandTypeByName(cmdName) ?? commandType.say;
    const staticArgs = instr.staticArgs ?? {};
    const args: Array<{ key: string; value: string | boolean | number }> = [];
    for (const [k, v] of Object.entries(staticArgs)) {
      if (k === 'content' || k === 'commandRaw' || k === '__plugin') continue;
      if (typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number') {
        args.push({ key: k, value: v });
      }
    }
    if ((instr.flags & InstrFlags.AUTO_NEXT) !== 0 && !args.some((a) => a.key === 'next')) {
      args.push({ key: 'next', value: true });
    }
    return {
      command: cmd,
      commandRaw: typeof staticArgs.commandRaw === 'string' ? staticArgs.commandRaw : cmdName,
      content: typeof staticArgs.content === 'string' ? staticArgs.content : '',
      args,
      sentenceAssets: [],
      subScene: [],
      inlineComment: '',
      isLineBreakHolder: false,
      ...(instr.blockEnd !== undefined ? { blockEnd: instr.blockEnd } : {}),
      ...(instr.branchNext !== undefined ? { branchNext: instr.branchNext } : {}),
      ...(instr.jumpTarget !== undefined ? { jumpTarget: instr.jumpTarget } : {}),
    };
  });

  // Attach scene-level asset & subscene hints on index 0 so progress prefetcher sees them
  if (sentenceList.length > 0) {
    sentenceList[0].sentenceAssets = assetsList;
    sentenceList[0].subScene = compiled.subScenes.map((s) =>
      s.startsWith('./game/') ? s : `./game/scene/${s}`,
    );
  }

  return {
    sceneName: compiled.sceneName,
    sceneUrl: compiled.sceneUrl,
    sentenceList,
    assetsList,
    subSceneList: compiled.subScenes.map((s) => (s.startsWith('./game/') ? s : `./game/scene/${s}`)),
  };
}

export async function ensureCompiledMacrosLoaded(): Promise<void> {
  if (macrosLoadedPromise) return macrosLoadedPromise;
  macrosLoadedPromise = activeManifest
    .loadMacros()
    .then((mod) => {
      const table = mod.loadCompiledMacros();
      WebGAL.vm.registerMacros(table);
      logger.info(`[AOT] Loaded ${Object.keys(table).length} compiled subroutine macro(s)`);
    })
    .catch((err) => {
      logger.warn('[AOT] Failed to load compiled macros', err);
    });
  return macrosLoadedPromise;
}

export function getCompiledSceneFromCache(sceneUrlOrId: string): ICompiledScene | undefined {
  const id = normalizeSceneIdFromUrl(sceneUrlOrId);
  return compiledSceneCache.get(id);
}

export function hasStaticScene(sceneUrlOrId: string): boolean {
  const id = normalizeSceneIdFromUrl(sceneUrlOrId);
  return Object.prototype.hasOwnProperty.call(activeManifest.scenes, id);
}

export async function loadCompiledScene(
  sceneUrlOrId: string,
  sceneName?: string,
): Promise<{ compiled: ICompiledScene | null; scene: IScene }> {
  await ensureCompiledMacrosLoaded();
  const sceneId = normalizeSceneIdFromUrl(sceneUrlOrId);
  if (WebGAL.textTableManager.isEnabled()) {
    await WebGAL.textTableManager.ensureSceneTextLoaded(sceneId);
  }
  const cached = compiledSceneCache.get(sceneId);
  if (cached) {
    return { compiled: cached, scene: buildLegacySceneBridge(cached) };
  }

  const loader = activeManifest.scenes[sceneId];
  if (loader) {
    const mod = await loader();
    const compiled = mod.default;
    compiledSceneCache.set(sceneId, compiled);
    const bridge = buildLegacySceneBridge(compiled);
    WebGAL.sceneManager.cacheScene(bridge);
    return { compiled, scene: bridge };
  }

  // Optional fallback: ONLY available when `@webgal/plugin-runtime-parser` is installed
  const runtimeParser = WebGAL.pluginHost.getRuntimeParser();
  if (runtimeParser) {
    const url = sceneUrlOrId.startsWith('./game/') || /^https?:\/\//.test(sceneUrlOrId)
      ? sceneUrlOrId
      : `./game/scene/${sceneUrlOrId}`;
    const raw = await sceneFetcher(url);
    const parsed = runtimeParser.parseScene(raw, sceneName ?? sceneUrlOrId, url) as IScene;
    WebGAL.sceneManager.cacheScene(parsed);
    WebGAL.macroManager.registerFromScene(parsed, false);
    return { compiled: null, scene: parsed };
  }

  throw new Error(
    `[AOT] Scene '${sceneId}' not found in static manifest (and @webgal/plugin-runtime-parser is not enabled)`,
  );
}

export function getCompiledManifest(): IWebGALCompiledManifest {
  return activeManifest;
}

export function resolveScenePcForRestore(
  compiled: ICompiledScene | null,
  anchor: IPersistAnchor | undefined,
  legacySentenceId: number,
): number {
  if (!compiled) {
    return Math.max(0, legacySentenceId);
  }
  if (anchor) {
    return resolveAnchorToPc(compiled, { ...anchor, legacySentenceId });
  }
  return resolveAnchorToPc(compiled, {
    sceneId: compiled.sceneId,
    legacySentenceId,
  });
}

export type { ICompiledSceneJSON };
