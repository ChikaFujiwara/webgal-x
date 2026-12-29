/**
 * vite-plugin-webgal: Build-time AOT script compilation for WebGAL.
 * Emits separate `scene.ir.json` + sparse `scene.expr.js` + dev `scene.ir.map`
 * via Vite virtual modules so Rollup/Vite automatically code-splits per scene.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { searchForWorkspaceRoot, type Plugin, type ResolvedConfig } from 'vite';
import {
  compileProject,
  ICompileProjectResult,
  mergeSceneTextTableOverride,
  resolveBuildPresets,
  WebGALBuildPreset,
  WebGALPluginManifest,
} from '@webgal/compiler';
import { createShellStaticMiddleware, createStaticMountMiddleware } from './devServe.js';
import {
  copyShellAssets,
  injectBootShellHtml,
  resolveShellAssetsDir,
  type WebGALShellOptions,
} from './shell.js';

export type { WebGALShellOptions } from './shell.js';

export interface WebGALVitePluginOptions {
  /** Directory containing game assets and `scene/`, `config.txt`, `macros.txt`. Defaults to `public/game`. */
  gameDir?: string;
  /** Optional directory or JSON file containing pre-built `HIRScene` JSON files (skips `.txt` parsing). */
  hirDir?: string;
  /** Entry scene filename or id. Defaults to `'start.txt'`. */
  entryScene?: string;
  /** Build-time presets containing plugin manifests and shell defaults (zero browser deps). */
  presets?: readonly WebGALBuildPreset[];
  /** Pure-metadata plugin manifests (`/manifest` entry only, zero browser deps). */
  manifests?: readonly WebGALPluginManifest[];
  /** Optional externalized text table locales (e.g. `['zh-CN', 'ja-JP']`). */
  externalTextLocales?: readonly string[];
  /** When `externalTextLocales` is enabled, strip inline dialogue/choice text from IR/expr. Defaults to `true`. */
  stripInlineText?: boolean;
  /** Runtime base URL used to fetch external text tables. Defaults to `'./locale'`. */
  textTableBaseUrl?: string;
  /** Block production builds on static validation errors. Defaults to `true`. */
  strictValidation?: boolean;
  /** Custom path for asset index cache JSON. */
  cacheFilePath?: string;
  /** Max H-IR node count for compile-time macro inlining. */
  inlineThreshold?: number;
  /** Inject WebGAL boot shell HTML/scripts and copy static shell assets (`icons/`, `manifest.json`, etc.). */
  shell?: boolean | WebGALShellOptions;
  /** Mount `gameDir` at `/game/` in `vite dev` / `vite preview` when outside `publicDir`. Defaults to `true`. */
  serveGameDir?: boolean;
}

const VIRTUAL_MANIFEST_ID = 'virtual:webgal-manifest';
const VIRTUAL_MACROS_ID = 'virtual:webgal-macros';
const VIRTUAL_MACROS_JSON_ID = 'virtual:webgal-macros-data.json';
const VIRTUAL_MACROS_EXPR_ID = 'virtual:webgal-macros-expr.js';
const SCENE_PREFIX = 'virtual:webgal-scene/';
const SCENE_IR_PREFIX = 'virtual:webgal-scene-ir/';
const SCENE_EXPR_PREFIX = 'virtual:webgal-scene-expr/';
const SCENE_MAP_PREFIX = 'virtual:webgal-scene-map/';

const RESOLVED_PREFIX = '\0';

function encodeSceneModuleKey(sceneId: string): string {
  return encodeURIComponent(sceneId);
}

function decodeSceneModuleKey(key: string): string {
  try {
    return decodeURIComponent(key);
  } catch {
    return key;
  }
}

export default function webgalVitePlugin(options: WebGALVitePluginOptions = {}): Plugin {
  let resolvedConfig: ResolvedConfig | null = null;
  let compileResult: ICompileProjectResult | null = null;
  let isDev = false;
  const resolvedPresetBundle = resolveBuildPresets(options.presets, options.manifests);
  const textTableBaseUrl = options.textTableBaseUrl ?? './locale';
  const externalTextLocales = options.externalTextLocales ? [...options.externalTextLocales] : [];

  const ensureCompiled = (): ICompileProjectResult => {
    if (compileResult) return compileResult;
    const root = resolvedConfig?.root ?? process.cwd();
    const gameDir = options.gameDir ? path.resolve(root, options.gameDir) : path.resolve(root, 'public/game');
    const hirDir = options.hirDir ? path.resolve(root, options.hirDir) : undefined;
    const cacheFilePath = options.cacheFilePath ?? path.resolve(root, 'node_modules/.cache/webgal/asset-index.json');
    compileResult = compileProject({
      gameDir,
      hirDir,
      entryScene: options.entryScene ?? 'start.txt',
      manifests: resolvedPresetBundle.manifests,
      dev: isDev,
      cacheFilePath,
      inlineThreshold: options.inlineThreshold,
      externalTextLocales: externalTextLocales.length > 0 ? externalTextLocales : undefined,
      stripInlineText: options.stripInlineText,
    });
    return compileResult;
  };

  const reportDiagnostics = (res: ICompileProjectResult) => {
    const logger = resolvedConfig?.logger;
    for (const w of res.warnings) {
      const msg = `[vite-plugin-webgal] WARN ${w.code} ${w.file}:${w.line} — ${w.message}`;
      if (logger) logger.warn(msg);
      else console.warn(msg);
    }
    for (const e of res.errors) {
      const msg = `[vite-plugin-webgal] ERROR ${e.code} ${e.file}:${e.line} — ${e.message}`;
      if (logger) logger.error(msg);
      else console.error(msg);
    }
    const strict = options.strictValidation ?? true;
    if (strict && !isDev && res.errors.length > 0) {
      const summary = res.errors.slice(0, 5).map((e) => `${e.file}:${e.line} [${e.code}] ${e.message}`).join('\n');
      throw new Error(`[vite-plugin-webgal] AOT validation failed with ${res.errors.length} error(s):\n${summary}`);
    }
  };

  const resolveShellOpts = (): WebGALShellOptions | null => {
    if (!options.shell) return null;
    const base: WebGALShellOptions = options.shell === true ? {} : options.shell;
    if (base.live2d === undefined) {
      return {
        ...base,
        live2d: resolvedPresetBundle.shell.live2d ?? false,
      };
    }
    return base;
  };

  const createLocaleMiddleware = (gameDir: string) => {
    const localeDir = path.join(gameDir, 'locale');
    return (
      req: { url?: string },
      res: { statusCode: number; setHeader: (k: string, v: string) => void; end: (b?: string) => void },
      next: () => void,
    ) => {
      const rawUrl = (req.url ?? '').split('?')[0];
      if (!rawUrl.startsWith('/locale/') || !rawUrl.endsWith('.json')) {
        return next();
      }
      const rel = decodeURIComponent(rawUrl.slice('/locale/'.length)).replace(/\\/g, '/');
      if (rel.includes('..')) {
        res.statusCode = 400;
        res.end('Bad Request');
        return;
      }
      const slashIdx = rel.indexOf('/');
      if (slashIdx <= 0) return next();
      const locale = rel.slice(0, slashIdx);
      const sceneId = rel.slice(slashIdx + 1).replace(/\.json$/i, '');

      const compiled = ensureCompiled();
      const baseTable = compiled.textTables.get(locale)?.get(sceneId);
      const diskPath = path.join(localeDir, locale, `${sceneId}.json`);
      const hasDisk = fs.existsSync(diskPath);

      if (!baseTable && !hasDisk) {
        return next();
      }

      try {
        let output = baseTable ?? { sceneId, locale, entries: {} };
        if (hasDisk) {
          const rawOverride = JSON.parse(fs.readFileSync(diskPath, 'utf-8'));
          output = mergeSceneTextTableOverride(output, rawOverride, locale);
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(output));
      } catch (err) {
        res.statusCode = 500;
        res.end(String(err));
      }
    };
  };

  const getPublicDirPath = (config: ResolvedConfig): string | false => {
    if (!config.publicDir) return false;
    return path.resolve(config.publicDir);
  };

  const shouldServeGameDir = (config: ResolvedConfig, gameDir: string): boolean => {
    if (options.serveGameDir === false) return false;
    if (!fs.existsSync(gameDir)) return false;
    const pub = getPublicDirPath(config);
    if (pub) {
      const normalizedGame = path.resolve(gameDir);
      if (normalizedGame === pub || normalizedGame.startsWith(pub + path.sep)) {
        return false;
      }
    }
    return true;
  };

  return {
    name: 'vite-plugin-webgal',
    config(userConfig) {
      const root = userConfig.root ? path.resolve(userConfig.root) : process.cwd();
      const allow = new Set<string>(userConfig.server?.fs?.allow ?? [searchForWorkspaceRoot(root)]);
      const gameDir = options.gameDir ? path.resolve(root, options.gameDir) : path.resolve(root, 'public/game');
      if (fs.existsSync(gameDir)) {
        allow.add(gameDir);
      }
      try {
        const req = createRequire(path.join(root, 'package.json'));
        const pkgPath = req.resolve('webgal-engine/package.json');
        const engineDir = fs.realpathSync(path.dirname(pkgPath));
        allow.add(engineDir);
      } catch {
        // Standalone engine repo or webgal-engine not installed as dependency
      }

      const existingExclude = userConfig.optimizeDeps?.exclude ?? [];
      const exclude = existingExclude.includes('webgal-engine')
        ? existingExclude
        : [...existingExclude, 'webgal-engine'];

      return {
        server: {
          fs: {
            allow: Array.from(allow),
          },
        },
        optimizeDeps: {
          exclude,
        },
      };
    },
    configResolved(config) {
      resolvedConfig = config;
      isDev = config.command === 'serve';
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const shellOpts = resolveShellOpts();
        if (!shellOpts || shellOpts.injectBootShell === false) {
          return html;
        }
        return injectBootShellHtml(html, shellOpts);
      },
    },
    configureServer(server) {
      const config = server.config;
      const root = config.root;
      const gameDir = options.gameDir ? path.resolve(root, options.gameDir) : path.resolve(root, 'public/game');
      if (externalTextLocales.length > 0) {
        server.middlewares.use(createLocaleMiddleware(gameDir));
      }
      if (shouldServeGameDir(config, gameDir)) {
        server.middlewares.use(createStaticMountMiddleware('/game/', gameDir));
      }
      const shellOpts = resolveShellOpts();
      if (shellOpts && shellOpts.copyShellAssets !== false) {
        const shellDir = resolveShellAssetsDir(root, shellOpts.shellAssetsDir);
        if (shellDir) {
          server.middlewares.use(createShellStaticMiddleware(shellDir, getPublicDirPath(config)));
        }
      }
    },
    configurePreviewServer(server) {
      const config = server.config;
      const root = config.root;
      const gameDir = options.gameDir ? path.resolve(root, options.gameDir) : path.resolve(root, 'public/game');
      if (externalTextLocales.length > 0) {
        server.middlewares.use(createLocaleMiddleware(gameDir));
      }
      if (shouldServeGameDir(config, gameDir)) {
        server.middlewares.use(createStaticMountMiddleware('/game/', gameDir));
      }
      const shellOpts = resolveShellOpts();
      if (shellOpts && shellOpts.copyShellAssets !== false) {
        const shellDir = resolveShellAssetsDir(root, shellOpts.shellAssetsDir);
        if (shellDir) {
          server.middlewares.use(createShellStaticMiddleware(shellDir, getPublicDirPath(config)));
        }
      }
    },
    writeBundle(outputOptions) {
      if (!resolvedConfig) return;
      const outDir = outputOptions.dir ?? path.resolve(resolvedConfig.root, resolvedConfig.build.outDir);

      // Emit external text tables (`locale/<locale>/<sceneId>.json`)
      if (externalTextLocales.length > 0) {
        const compiled = ensureCompiled();
        for (const [locale, sceneMap] of compiled.textTables) {
          for (const [sceneId, table] of sceneMap) {
            const targetPath = path.join(outDir, 'locale', locale, `${sceneId}.json`);
            fs.mkdirSync(path.dirname(targetPath), { recursive: true });
            fs.writeFileSync(targetPath, JSON.stringify(table, null, 2), 'utf-8');
          }
        }
      }

      const shellOpts = resolveShellOpts();
      if (!shellOpts || shellOpts.copyShellAssets === false) return;
      const shellDir = resolveShellAssetsDir(resolvedConfig.root, shellOpts.shellAssetsDir);
      if (shellDir) {
        copyShellAssets(shellDir, outDir, getPublicDirPath(resolvedConfig));
      }
    },
    buildStart() {
      compileResult = null;
      const res = ensureCompiled();
      resolvedConfig?.logger.info(
        `[vite-plugin-webgal] Compiled ${res.sceneList.length} scene(s), ${res.macroCount} subroutine macro(s), ${res.warnings.length} warning(s), ${res.errors.length} error(s) (asset cache hit: ${res.cacheStats.hitDirs.length}, scanned: ${res.cacheStats.scannedDirs.length})`,
      );
      reportDiagnostics(res);
    },
    handleHotUpdate(ctx) {
      const root = resolvedConfig?.root ?? process.cwd();
      const gameDir = options.gameDir ? path.resolve(root, options.gameDir) : path.resolve(root, 'public/game');
      const localeDir = path.join(gameDir, 'locale');
      const normalizedFile = path.resolve(ctx.file);
      // Hot-patching external text table JSON does NOT require recompiling script IR!
      if (normalizedFile.startsWith(localeDir + path.sep) && normalizedFile.endsWith('.json')) {
        ctx.server.ws.send({ type: 'full-reload' });
        return [];
      }
      const hirDir = options.hirDir ? path.resolve(root, options.hirDir) : undefined;
      const inGameDir = normalizedFile.startsWith(gameDir) && (normalizedFile.endsWith('.txt') || normalizedFile.endsWith('.json'));
      const inHirDir = Boolean(hirDir && normalizedFile.startsWith(hirDir) && normalizedFile.endsWith('.json'));
      if (inGameDir || inHirDir) {
        compileResult = null;
        ensureCompiled();
        // Full static recompile consistency: invalidate manifest and trigger reload
        const mod = ctx.server.moduleGraph.getModuleById(RESOLVED_PREFIX + VIRTUAL_MANIFEST_ID);
        if (mod) {
          ctx.server.moduleGraph.invalidateModule(mod);
        }
        ctx.server.ws.send({ type: 'full-reload' });
        return [];
      }
      return undefined;
    },
    resolveId(id) {
      if (
        id === VIRTUAL_MANIFEST_ID ||
        id === VIRTUAL_MACROS_ID ||
        id === VIRTUAL_MACROS_JSON_ID ||
        id === VIRTUAL_MACROS_EXPR_ID ||
        id.startsWith(SCENE_PREFIX) ||
        id.startsWith(SCENE_IR_PREFIX) ||
        id.startsWith(SCENE_EXPR_PREFIX) ||
        id.startsWith(SCENE_MAP_PREFIX)
      ) {
        return RESOLVED_PREFIX + id;
      }
      return null;
    },
    load(resolvedId) {
      if (!resolvedId.startsWith(RESOLVED_PREFIX)) return null;
      const id = resolvedId.slice(RESOLVED_PREFIX.length);
      const res = ensureCompiled();

      if (id === VIRTUAL_MANIFEST_ID) {
        const sceneLoaders = res.sceneList
          .map((s) => {
            const key = encodeSceneModuleKey(s.sceneId);
            return `  ${JSON.stringify(s.sceneId)}: () => import(${JSON.stringify(SCENE_PREFIX + key)}),`;
          })
          .join('\n');

        return [
          `export const entryScene = ${JSON.stringify(res.entrySceneId)};`,
          `export const gameConfig = ${JSON.stringify(res.gameConfig)};`,
          `export const sceneMetaList = ${JSON.stringify(res.sceneList)};`,
          `export const scenes = {\n${sceneLoaders}\n};`,
          `export const loadMacros = () => import(${JSON.stringify(VIRTUAL_MACROS_ID)});`,
          `export const flowchartGraph = ${JSON.stringify(res.flowchartGraph)};`,
          `export const appreciationAssets = ${JSON.stringify(res.appreciationAssets)};`,
          `export const unusedAssets = ${JSON.stringify(res.unusedAssets)};`,
          `export const textLocales = ${JSON.stringify(res.textLocales)};`,
          `export const defaultTextLocale = ${JSON.stringify(res.defaultTextLocale ?? '')};`,
          `export const textTableBaseUrl = ${JSON.stringify(textTableBaseUrl)};`,
          `export const diagnostics = ${JSON.stringify({ errors: res.errors, warnings: res.warnings })};`,
        ].join('\n');
      }

      if (id === VIRTUAL_MACROS_JSON_ID) {
        return res.macrosJson;
      }

      if (id === VIRTUAL_MACROS_EXPR_ID) {
        return res.macrosExprCode;
      }

      if (id === VIRTUAL_MACROS_ID) {
        return [
          `import { decodeCompiledScene } from '@webgal/compiler/ir';`,
          `import macroData from ${JSON.stringify(VIRTUAL_MACROS_JSON_ID)};`,
          `import { macroExprs } from ${JSON.stringify(VIRTUAL_MACROS_EXPR_ID)};`,
          `export function loadCompiledMacros() {`,
          `  const table = {};`,
          `  for (const m of macroData.macros) {`,
          `    const decoded = decodeCompiledScene(m, macroExprs[m.macroId] ?? []);`,
          `    table[m.macroId] = { ...decoded, defaultArgs: m.defaultArgs };`,
          `  }`,
          `  return table;`,
          `}`,
        ].join('\n');
      }

      if (id.startsWith(SCENE_PREFIX)) {
        const key = id.slice(SCENE_PREFIX.length);
        const sceneId = decodeSceneModuleKey(key);
        const artifact = res.scenes.get(sceneId);
        if (!artifact) {
          throw new Error(`[vite-plugin-webgal] Unknown scene '${sceneId}'`);
        }
        const imports = [
          `import { decodeCompiledScene } from '@webgal/compiler/ir';`,
          `import irData from ${JSON.stringify(SCENE_IR_PREFIX + key + '.json')};`,
          `import { exprs } from ${JSON.stringify(SCENE_EXPR_PREFIX + key + '.js')};`,
        ];
        if (isDev && artifact.sourceMapJson) {
          imports.push(`import sourceMap from ${JSON.stringify(SCENE_MAP_PREFIX + key + '.json')};`);
          imports.push(`export default decodeCompiledScene(irData, exprs, sourceMap);`);
        } else {
          imports.push(`export default decodeCompiledScene(irData, exprs);`);
        }
        return imports.join('\n');
      }

      if (id.startsWith(SCENE_IR_PREFIX)) {
        const rawKey = id.slice(SCENE_IR_PREFIX.length).replace(/\.json$/, '');
        const artifact = res.scenes.get(decodeSceneModuleKey(rawKey));
        return artifact ? artifact.irJson : '{}';
      }

      if (id.startsWith(SCENE_EXPR_PREFIX)) {
        const rawKey = id.slice(SCENE_EXPR_PREFIX.length).replace(/\.js$/, '');
        const artifact = res.scenes.get(decodeSceneModuleKey(rawKey));
        return artifact ? artifact.exprCode : 'export const exprs = [];\n';
      }

      if (id.startsWith(SCENE_MAP_PREFIX)) {
        const rawKey = id.slice(SCENE_MAP_PREFIX.length).replace(/\.json$/, '');
        const artifact = res.scenes.get(decodeSceneModuleKey(rawKey));
        return artifact?.sourceMapJson ?? '{"sceneId":"","mappings":{}}';
      }

      return null;
    },
  };
}
