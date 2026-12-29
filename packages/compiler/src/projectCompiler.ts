/**
 * Full-project AOT compiler pipeline:
 * 1. Load & compile `game/config.txt`
 * 2. Load/update `AssetIndexCache` (with mtime caching, exact case sensitivity)
 * 3. Parse global macros (`macros.txt` + `Macro_files`) and all scenes into H-IR
 * 4. Run three-track macro pass (hygienic inline expansion + CALL_MACRO + constant propagation)
 * 5. Lower H-IR -> compact `scene.ir.json` + sparse `scene.expr.js` + dev `scene.ir.map`
 * 6. Run graded static validation & produce manifest metadata
 */
import fs from 'node:fs';
import path from 'node:path';
import type {
  IAppreciationManifestEntry,
  ICompiledGameConfig,
  ICompiledMacroJSON,
  ICompilerDiagnostic,
  IExternalTextEntry,
  IFlowchartGraph,
  ISceneTextTable,
} from './ir/types.js';
import {
  resolveBuildPresets,
  type WebGALBuildPreset,
  type WebGALBuildPresetShellDefaults,
  type WebGALPluginManifest,
} from './ir/plugin.js';
import type { HIRArgValue, HIRMacroDefNode, HIRScene } from './hir/types.js';
import { validateHIRScene } from './hir/validate.js';
import { compileGameConfig } from './frontend/configCompiler.js';
import { normalizeSceneId, parseWebGALSceneToHIR } from './frontend/webgalFrontend.js';
import { runMacroPass } from './passes/macroPass.js';
import { lowerHIRScene, lowerMacroToJSON } from './passes/loweringPass.js';
import { emitMacroTableModule, emitSceneArtifacts, IEmittedSceneArtifacts } from './codegen/emitter.js';
import { AssetIndexCache } from './validator/assetIndexCache.js';
import { validateProject } from './validator/validator.js';

export interface ICompileProjectOptions {
  gameDir: string;
  /** Optional directory or JSON file containing pre-built `HIRScene` JSON files (skips `.txt` parsing). */
  hirDir?: string;
  /** Optional in-memory `HIRScene[]` array (takes precedence over `hirDir` and `gameDir/scene/*.txt`). */
  hirScenes?: HIRScene[];
  entryScene?: string;
  presets?: readonly WebGALBuildPreset[];
  manifests?: readonly WebGALPluginManifest[];
  dev?: boolean;
  cacheFilePath?: string;
  inlineThreshold?: number;
  externalTextLocales?: readonly string[];
  stripInlineText?: boolean;
  localeDir?: string;
}

export interface ICompileProjectResult {
  entrySceneId: string;
  gameConfig: ICompiledGameConfig;
  scenes: Map<string, IEmittedSceneArtifacts>;
  sceneList: Array<{ sceneId: string; sceneName: string; sceneUrl: string }>;
  macrosJson: string;
  macrosExprCode: string;
  macroCount: number;
  flowchartGraph: IFlowchartGraph;
  appreciationAssets: IAppreciationManifestEntry[];
  unusedAssets: string[];
  errors: ICompilerDiagnostic[];
  warnings: ICompilerDiagnostic[];
  cacheStats: { hitDirs: string[]; scannedDirs: string[] };
  resolvedShellDefaults: WebGALBuildPresetShellDefaults;
  textLocales: string[];
  defaultTextLocale?: string;
  textTables: Map<string, Map<string, ISceneTextTable>>;
}

export function mergeSceneTextTableOverride(
  base: ISceneTextTable,
  overrideRaw: unknown,
  locale: string,
): ISceneTextTable {
  const merged: Record<string, IExternalTextEntry> = { ...base.entries };
  if (overrideRaw && typeof overrideRaw === 'object' && !Array.isArray(overrideRaw)) {
    const obj = overrideRaw as Record<string, unknown>;
    const rawEntries =
      obj.entries && typeof obj.entries === 'object' && !Array.isArray(obj.entries)
        ? (obj.entries as Record<string, unknown>)
        : obj;
    for (const [textId, val] of Object.entries(rawEntries)) {
      if (typeof val === 'string') {
        const prev = merged[textId];
        merged[textId] = {
          ...(prev ?? {}),
          text: val,
        };
      } else if (val && typeof val === 'object' && !Array.isArray(val)) {
        const v = val as Record<string, unknown>;
        const prev = merged[textId];
        const nextText = typeof v.text === 'string' ? v.text : prev?.text ?? '';
        const nextSpeaker = typeof v.speaker === 'string' ? v.speaker : prev?.speaker;
        const nextLockedText = typeof v.lockedText === 'string' ? v.lockedText : prev?.lockedText;
        merged[textId] = {
          text: nextText,
          ...(nextSpeaker !== undefined ? { speaker: nextSpeaker } : {}),
          ...(nextLockedText !== undefined ? { lockedText: nextLockedText } : {}),
        };
      }
    }
  }
  return {
    sceneId: base.sceneId,
    locale,
    entries: merged,
  };
}

function listJsonFilesRecursive(currentDir: string, out: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      listJsonFilesRecursive(full, out);
    } else if (entry.isFile() && /\.json$/i.test(entry.name)) {
      out.push(full);
    }
  }
}

interface IHIRBundlePayload {
  scenes: HIRScene[];
  globalConsts?: Record<string, HIRArgValue>;
  globalMacros?: HIRMacroDefNode[];
}

function loadHIRScenesFromPath(hirPath: string): IHIRBundlePayload {
  const resolved = path.resolve(hirPath);
  const stat = fs.statSync(resolved);
  const scenes: HIRScene[] = [];
  const globalConsts: Record<string, HIRArgValue> = {};
  const globalMacros: HIRMacroDefNode[] = [];

  const absorb = (raw: unknown, sourceFile: string) => {
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (item && typeof item === 'object' && 'sceneId' in item) {
          scenes.push(item as HIRScene);
        }
      }
      return;
    }
    if (!raw || typeof raw !== 'object') {
      throw new Error(`[compiler] Invalid H-IR JSON in '${sourceFile}'`);
    }
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.scenes)) {
      if (obj.globalConsts && typeof obj.globalConsts === 'object') {
        Object.assign(globalConsts, obj.globalConsts as Record<string, HIRArgValue>);
      }
      if (Array.isArray(obj.globalMacros)) {
        for (const m of obj.globalMacros) {
          if (m && typeof m === 'object' && 'name' in m) {
            globalMacros.push(m as HIRMacroDefNode);
          }
        }
      }
      for (const item of obj.scenes) {
        if (item && typeof item === 'object' && 'sceneId' in item) {
          scenes.push(item as HIRScene);
        }
      }
      return;
    }
    if ('sceneId' in obj && Array.isArray(obj.body)) {
      scenes.push(obj as unknown as HIRScene);
      return;
    }
    throw new Error(`[compiler] Unrecognized H-IR JSON shape in '${sourceFile}'`);
  };

  if (stat.isFile()) {
    const raw = JSON.parse(fs.readFileSync(resolved, 'utf-8'));
    absorb(raw, resolved);
  } else {
    const allFiles: string[] = [];
    listJsonFilesRecursive(resolved, allFiles);
    allFiles.sort();
    // Prefer *.hir.json if any exist in the directory
    const hirFiles = allFiles.filter((f) => /\.hir\.json$/i.test(f));
    const targetFiles = hirFiles.length > 0 ? hirFiles : allFiles;
    for (const file of targetFiles) {
      const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
      absorb(raw, file);
    }
  }

  return { scenes, globalConsts, globalMacros };
}

function listSceneFilesRecursive(baseDir: string, currentDir: string, out: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      listSceneFilesRecursive(baseDir, full, out);
    } else if (entry.isFile() && /\.txt$/i.test(entry.name)) {
      out.push(path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
}

export function compileProject(options: ICompileProjectOptions): ICompileProjectResult {
  const gameDir = path.resolve(options.gameDir);
  const { manifests, shell: resolvedShellDefaults } = resolveBuildPresets(options.presets, options.manifests);
  const entrySceneId = normalizeSceneId(options.entryScene ?? 'start.txt');
  const dev = options.dev ?? false;
  const textLocales = options.externalTextLocales ? [...options.externalTextLocales] : [];
  const externalTextEnabled = textLocales.length > 0;
  const defaultTextLocale = textLocales[0];
  const localeDir = options.localeDir ? path.resolve(options.localeDir) : path.join(gameDir, 'locale');

  // 1. Config
  const configPath = path.join(gameDir, 'config.txt');
  const gameConfig: ICompiledGameConfig = fs.existsSync(configPath)
    ? compileGameConfig(fs.readFileSync(configPath, 'utf-8'))
    : { items: [], map: {} };

  // 2. Asset index cache
  const cacheFilePath = options.cacheFilePath ?? path.join(gameDir, '..', '..', 'node_modules', '.cache', 'webgal', 'asset-index.json');
  const assetIndex = new AssetIndexCache(gameDir, cacheFilePath);
  assetIndex.load();

  // 3. Global macros
  const globalMacros = new Map<string, HIRMacroDefNode>();
  const globalConsts: Record<string, unknown> = {};
  const priorDiagnostics: ICompilerDiagnostic[] = [];

  const macroCandidates: string[] = [path.join(gameDir, 'macros.txt')];
  const macroFilesRaw = gameConfig.map.Macro_files;
  if (typeof macroFilesRaw === 'string') {
    for (const f of macroFilesRaw.split('|').map((s) => s.trim()).filter(Boolean)) {
      if (f.includes('/')) {
        macroCandidates.push(path.join(gameDir, f.replace(/^\.\/game\//, '')));
      } else {
        macroCandidates.push(path.join(gameDir, 'scene', f));
      }
    }
  }

  for (const mPath of macroCandidates) {
    if (!fs.existsSync(mPath)) continue;
    const raw = fs.readFileSync(mPath, 'utf-8');
    const rel = path.relative(gameDir, mPath).replace(/\\/g, '/');
    const parsed = parseWebGALSceneToHIR(raw, path.basename(mPath), `./game/${rel}`, rel, {
      manifests,
      isGlobalMacroFile: true,
    });
    priorDiagnostics.push(...parsed.diagnostics);
    Object.assign(globalConsts, parsed.scene.consts);
    for (const m of parsed.scene.macros) {
      globalMacros.set(m.name, m);
    }
  }

  // 4. Load scenes into H-IR (in-memory hirScenes -> external hirDir -> gameDir/scene/*.txt)
  const hirScenes: HIRScene[] = [];
  if (options.hirScenes) {
    hirScenes.push(...options.hirScenes);
  } else if (options.hirDir) {
    const loaded = loadHIRScenesFromPath(options.hirDir);
    if (loaded.globalConsts) {
      Object.assign(globalConsts, loaded.globalConsts);
    }
    if (loaded.globalMacros) {
      for (const m of loaded.globalMacros) {
        globalMacros.set(m.name, m);
      }
    }
    for (const s of loaded.scenes) {
      const check = validateHIRScene(s);
      if (!check.valid) {
        throw new Error(
          `[compiler] Invalid H-IR scene '${s?.sceneId ?? '<unknown>'}': ${check.errors.join('; ')}`,
        );
      }
    }
    hirScenes.push(...loaded.scenes);
  } else {
    const sceneDir = path.join(gameDir, 'scene');
    const relSceneFiles: string[] = [];
    listSceneFilesRecursive(sceneDir, sceneDir, relSceneFiles);
    relSceneFiles.sort();

    for (const rel of relSceneFiles) {
      const full = path.join(sceneDir, rel);
      const raw = fs.readFileSync(full, 'utf-8');
      const sceneUrl = `./game/scene/${rel}`;
      const parsed = parseWebGALSceneToHIR(raw, rel, sceneUrl, `scene/${rel}`, { manifests });
      priorDiagnostics.push(...parsed.diagnostics);
      hirScenes.push(parsed.scene);
    }
  }

  // 5. Three-track macro pass
  const macroRes = runMacroPass(hirScenes, {
    globalMacros,
    inlineThreshold: options.inlineThreshold,
  });
  priorDiagnostics.push(...macroRes.diagnostics);

  // 6. Lower all scenes
  const loweredScenes = macroRes.scenes.map((hir) =>
    lowerHIRScene(hir, {
      manifests,
      globalConsts,
      propagatedAssets: macroRes.propagatedAssetsByScene.get(hir.sceneId),
      dev,
      ...(externalTextEnabled
        ? {
            externalText: {
              enabled: true,
              defaultLocale: defaultTextLocale,
              stripInlineText: options.stripInlineText ?? true,
            },
          }
        : {}),
    }),
  );

  // Build external text tables per locale (with optional disk override merge)
  const textTables = new Map<string, Map<string, ISceneTextTable>>();
  if (externalTextEnabled) {
    for (const locale of textLocales) {
      const sceneMap = new Map<string, ISceneTextTable>();
      for (const res of loweredScenes) {
        const baseTable = res.textTable ?? {
          sceneId: res.sceneJson.sceneId,
          locale,
          entries: {},
        };
        const overridePath = path.join(localeDir, locale, `${res.sceneJson.sceneId}.json`);
        if (fs.existsSync(overridePath)) {
          try {
            const overrideRaw = JSON.parse(fs.readFileSync(overridePath, 'utf-8'));
            sceneMap.set(res.sceneJson.sceneId, mergeSceneTextTableOverride(baseTable, overrideRaw, locale));
          } catch (err) {
            priorDiagnostics.push({
              severity: 'warning',
              code: 'LOCALE_OVERRIDE_PARSE_ERROR',
              message: `Failed to parse locale override '${overridePath}': ${(err as Error).message}`,
              file: overridePath,
              line: 1,
            });
            sceneMap.set(res.sceneJson.sceneId, { ...baseTable, locale });
          }
        } else {
          sceneMap.set(res.sceneJson.sceneId, { ...baseTable, locale });
        }
      }
      textTables.set(locale, sceneMap);
    }
  }

  // Lower subroutine macros
  const compiledMacros: Array<{ json: ICompiledMacroJSON; exprCodes: readonly string[] }> = [];
  for (const [macroKey, def] of macroRes.subroutineMacros) {
    compiledMacros.push(lowerMacroToJSON(macroKey, def, { manifests, globalConsts, dev }));
  }

  // 7. Graded static validation
  const validation = validateProject({
    entrySceneId,
    loweredScenes,
    priorDiagnostics,
    assetIndex,
    manifests,
  });

  // 8. Emit separate artifacts
  const scenes = new Map<string, IEmittedSceneArtifacts>();
  const sceneList: Array<{ sceneId: string; sceneName: string; sceneUrl: string }> = [];
  for (const res of loweredScenes) {
    const artifacts = emitSceneArtifacts(res.sceneJson, res.exprCodes, res.sourceMap);
    scenes.set(artifacts.sceneId, artifacts);
    sceneList.push({
      sceneId: res.sceneJson.sceneId,
      sceneName: res.sceneJson.sceneName,
      sceneUrl: res.sceneJson.sceneUrl,
    });
  }

  const macroBundle = emitMacroTableModule(compiledMacros);

  return {
    entrySceneId,
    gameConfig,
    scenes,
    sceneList,
    macrosJson: macroBundle.jsonStr,
    macrosExprCode: macroBundle.exprModuleCode,
    macroCount: compiledMacros.length,
    flowchartGraph: validation.flowchartGraph,
    appreciationAssets: validation.appreciationAssets,
    unusedAssets: validation.unusedAssets,
    errors: validation.errors,
    warnings: validation.warnings,
    cacheStats: {
      hitDirs: assetIndex.cacheHitDirs,
      scannedDirs: assetIndex.scannedDirs,
    },
    resolvedShellDefaults,
    textLocales,
    ...(defaultTextLocale !== undefined ? { defaultTextLocale } : {}),
    textTables,
  };
}

/**
 * Compile an already-built H-IR scene collection (e.g. from external KAG3/KRKR2 -> H-IR frontends).
 */
export function compileHIRScenes(
  hirScenes: HIRScene[],
  options: {
    globalMacros?: ReadonlyMap<string, HIRMacroDefNode>;
    globalConsts?: Readonly<Record<string, unknown>>;
    manifests?: readonly WebGALPluginManifest[];
    dev?: boolean;
    inlineThreshold?: number;
  } = {},
) {
  const macroRes = runMacroPass(hirScenes, {
    globalMacros: options.globalMacros,
    inlineThreshold: options.inlineThreshold,
  });
  const lowered = macroRes.scenes.map((hir) =>
    lowerHIRScene(hir, {
      manifests: options.manifests,
      globalConsts: options.globalConsts,
      propagatedAssets: macroRes.propagatedAssetsByScene.get(hir.sceneId),
      dev: options.dev,
    }),
  );
  const macros: Array<{ json: ICompiledMacroJSON; exprCodes: readonly string[] }> = [];
  for (const [k, def] of macroRes.subroutineMacros) {
    macros.push(lowerMacroToJSON(k, def, { manifests: options.manifests, globalConsts: options.globalConsts, dev: options.dev }));
  }
  return {
    lowered,
    macros,
    diagnostics: macroRes.diagnostics,
  };
}
