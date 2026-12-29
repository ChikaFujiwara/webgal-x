#!/usr/bin/env node
/**
 * Scaffolds a standalone Vite game project consuming `webgal-engine`, `@webgal/compiler`,
 * and `vite-plugin-webgal`, and optionally copies `packages/webgal/.env.local`
 * (Cloud Sync endpoint & token) to `<targetDir>/.env.local` without printing secret values.
 *
 * Usage:
 *   node packages/webgal/scripts/create-game-project.mjs <targetDir> [options]
 *
 * Options:
 *   --name="Game Title"                 Display title and package name slug
 *   --preset=classic-2d|minimal|full    Preset bundle (default: classic-2d)
 *   --game-dir="./game"                 Path to game assets directory relative to targetDir
 *   --no-copy-cloud-sync                Skip copying packages/webgal/.env.local
 *   --force                             Overwrite existing files in targetDir
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEBGAL_PKG_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(WEBGAL_PKG_DIR, '..', '..');
const COMPILER_PKG_DIR = path.join(REPO_ROOT, 'packages', 'compiler');
const VITE_PLUGIN_PKG_DIR = path.join(REPO_ROOT, 'packages', 'vite-plugin-webgal');
const ENV_LOCAL_SRC = path.join(WEBGAL_PKG_DIR, '.env.local');

const PRESET_MAP = {
  minimal: {
    manifestImport: 'minimalPresetManifest',
    manifestSubpath: 'webgal-engine/presets/manifests',
    runtimeImport: 'minimalPreset',
    runtimeSubpath: 'webgal-engine/presets/minimal',
  },
  'classic-2d': {
    manifestImport: 'classic2DPresetManifest',
    manifestSubpath: 'webgal-engine/presets/manifests',
    runtimeImport: 'classic2DPreset',
    runtimeSubpath: 'webgal-engine/presets/classic-2d',
  },
  full: {
    manifestImport: 'fullPresetManifest',
    manifestSubpath: 'webgal-engine/presets/manifests',
    runtimeImport: 'fullPreset',
    runtimeSubpath: 'webgal-engine/presets/full',
  },
};

function parseArgs(argv) {
  let targetDir = '';
  let name = '';
  let preset = 'classic-2d';
  let gameDir = './game';
  let copyCloudSync = true;
  let force = false;

  for (const arg of argv) {
    if (arg === '--no-copy-cloud-sync') {
      copyCloudSync = false;
    } else if (arg === '--force') {
      force = true;
    } else if (arg.startsWith('--name=')) {
      name = arg.slice('--name='.length).trim();
    } else if (arg.startsWith('--preset=')) {
      preset = arg.slice('--preset='.length).trim();
    } else if (arg.startsWith('--game-dir=')) {
      gameDir = arg.slice('--game-dir='.length).trim();
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: node packages/webgal/scripts/create-game-project.mjs <targetDir> [options]',
          'Options:',
          '  --name="Game Title"                 Display title',
          '  --preset=classic-2d|minimal|full    Preset bundle (default: classic-2d)',
          '  --game-dir="./game"                 Game assets dir relative to targetDir (default: ./game)',
          '  --no-copy-cloud-sync                Skip copying packages/webgal/.env.local',
          '  --force                             Overwrite existing files',
        ].join('\n'),
      );
      process.exit(0);
    } else if (!arg.startsWith('-') && !targetDir) {
      targetDir = arg;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (!targetDir) {
    throw new Error('Missing <targetDir>. Run with --help for usage.');
  }
  if (!Object.prototype.hasOwnProperty.call(PRESET_MAP, preset)) {
    throw new Error(`Invalid --preset '${preset}'. Expected one of: ${Object.keys(PRESET_MAP).join(', ')}`);
  }

  return { targetDir: path.resolve(targetDir), name, preset, gameDir, copyCloudSync, force };
}

function toPosix(p) {
  return p.replace(/\\/g, '/');
}

function toPackageSlug(title, fallbackDir) {
  const base = (title || path.basename(fallbackDir) || 'webgal-game')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'webgal-game';
}

function writeTemplateFile(filePath, content, force) {
  if (fs.existsSync(filePath) && !force) {
    console.log(`[skip] ${filePath} (already exists; pass --force to overwrite)`);
    return false;
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf-8');
  console.log(`[create] ${filePath}`);
  return true;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const presetInfo = PRESET_MAP[opts.preset];
  const displayName = opts.name || path.basename(opts.targetDir) || 'WebGAL Game';
  const pkgName = toPackageSlug(opts.name, opts.targetDir);

  fs.mkdirSync(opts.targetDir, { recursive: true });

  const compilerLink = `link:${toPosix(COMPILER_PKG_DIR)}`;
  const engineLink = `link:${toPosix(WEBGAL_PKG_DIR)}`;
  const vitePluginLink = `link:${toPosix(VITE_PLUGIN_PKG_DIR)}`;

  const packageJson = {
    name: pkgName,
    private: true,
    version: '0.1.0',
    type: 'module',
    scripts: {
      dev: 'vite --host --port 3000',
      build: 'vite build --base=./',
      preview: 'vite preview',
      typecheck: 'tsc --noEmit',
    },
    dependencies: {
      '@webgal/compiler': compilerLink,
      'webgal-engine': engineLink,
    },
    devDependencies: {
      typescript: '^5.6.3',
      vite: '^5.4.21',
      'vite-plugin-webgal': vitePluginLink,
    },
  };

  const viteConfigTs = `import { defineConfig, type PluginOption } from 'vite';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import webgal from 'vite-plugin-webgal';
import { ${presetInfo.manifestImport} } from '${presetInfo.manifestSubpath}';

const __dirname = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  publicDir: false,
  plugins: [
    webgal({
      gameDir: resolve(__dirname, ${JSON.stringify(opts.gameDir)}),
      entryScene: 'start.txt',
      presets: [${presetInfo.manifestImport}],
      shell: true,
    }) as unknown as PluginOption,
  ],
  build: {
    outDir: resolve(__dirname, 'dist'),
    emptyOutDir: true,
  },
});
`;

  const indexHtml = `<!DOCTYPE html>
<html lang="zh-Hans">
  <head>
    <meta charset="UTF-8" />
    <title>${displayName}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`;

  const tsconfigJson = {
    compilerOptions: {
      target: 'ESNext',
      module: 'ESNext',
      moduleResolution: 'Bundler',
      jsx: 'react-jsx',
      strict: true,
      skipLibCheck: true,
      noEmit: true,
      lib: ['DOM', 'DOM.Iterable', 'ESNext'],
    },
    include: ['src'],
  };

  const viteEnvDts = `/// <reference types="vite/client" />
/// <reference types="vite-plugin-webgal/client" />
`;

  const gameConfigTs = `import { defineWebGALGame } from 'webgal-engine';
import { ${presetInfo.runtimeImport} } from '${presetInfo.runtimeSubpath}';

export default defineWebGALGame({
  entryScene: 'start.txt',
  presets: [${presetInfo.runtimeImport}()],
  plugins: [],
});
`;

  const mainTsx = `import * as manifest from 'virtual:webgal-manifest';
import 'webgal-engine/style.css';
import 'webgal-engine/fonts.css';
import { mountWebGAL } from 'webgal-engine';
import gameConfig from './game.config';

mountWebGAL({
  target: '#root',
  manifest,
  gameConfig: {
    ...gameConfig,
    cloudSync: {
      endpoint: import.meta.env.VITE_CLOUD_SYNC_ENDPOINT,
      token: import.meta.env.VITE_CLOUD_SYNC_TOKEN,
    },
  },
});
`;

  const gitignore = `node_modules
dist
dist-ssr
*.local
.env.local
`;

  const envExample = `# Copy to .env.local and fill in your Cloud Sync worker endpoint & token.
# Do NOT commit .env.local or real tokens to git.
VITE_CLOUD_SYNC_ENDPOINT=https://your-worker.example.workers.dev
VITE_CLOUD_SYNC_TOKEN=your_token_here
`;

  writeTemplateFile(path.join(opts.targetDir, 'package.json'), JSON.stringify(packageJson, null, 2) + '\n', opts.force);
  writeTemplateFile(path.join(opts.targetDir, 'vite.config.ts'), viteConfigTs, opts.force);
  writeTemplateFile(path.join(opts.targetDir, 'index.html'), indexHtml, opts.force);
  writeTemplateFile(path.join(opts.targetDir, 'tsconfig.json'), JSON.stringify(tsconfigJson, null, 2) + '\n', opts.force);
  writeTemplateFile(path.join(opts.targetDir, 'src', 'vite-env.d.ts'), viteEnvDts, opts.force);
  writeTemplateFile(path.join(opts.targetDir, 'src', 'game.config.ts'), gameConfigTs, opts.force);
  writeTemplateFile(path.join(opts.targetDir, 'src', 'main.tsx'), mainTsx, opts.force);
  writeTemplateFile(path.join(opts.targetDir, '.gitignore'), gitignore, opts.force);
  writeTemplateFile(path.join(opts.targetDir, '.env.example'), envExample, opts.force);

  // Sync-copy packages/webgal/.env.local -> <targetDir>/.env.local (without printing secret contents)
  if (opts.copyCloudSync) {
    const destEnvLocal = path.join(opts.targetDir, '.env.local');
    if (!fs.existsSync(ENV_LOCAL_SRC)) {
      console.log(`[skip] Cloud Sync .env.local not found at ${ENV_LOCAL_SRC}; fill in .env.local from .env.example`);
    } else if (fs.existsSync(destEnvLocal) && !opts.force) {
      console.log(`[skip] ${destEnvLocal} (already exists; pass --force to overwrite)`);
    } else {
      fs.copyFileSync(ENV_LOCAL_SRC, destEnvLocal);
      console.log(`[copy] Cloud Sync config copied from packages/webgal/.env.local -> ${destEnvLocal}`);
    }
  } else {
    console.log('[skip] Cloud Sync .env.local copy disabled (--no-copy-cloud-sync)');
  }

  console.log(`\nDone! Created WebGAL standalone project '${displayName}' (preset: ${opts.preset}) at ${opts.targetDir}`);
  console.log('Next steps: cd into the project, ensure game/scene/start.txt exists, run `pnpm install && pnpm dev`.');
}

main();
