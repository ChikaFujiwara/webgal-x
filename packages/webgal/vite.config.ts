import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import loadVersion from 'vite-plugin-package-version';
import { resolve } from 'path';
import Info from 'unplugin-info/vite';

// https://vitejs.dev/config/

// @ts-ignore
const env = process.env.NODE_ENV;
console.log(env);

export default defineConfig(async () => {
  const { default: webgal } = await import('vite-plugin-webgal');
  const { defineWebGALBuildPreset } = await import('@webgal/compiler');
  const fullPresetManifest = defineWebGALBuildPreset({
    name: '@webgal/preset-full',
    version: '0.1.0',
    manifests: [
      {
        name: '@webgal/plugin-video',
        version: '0.1.0',
        commands: { playVideo: { argSchema: { skipOff: 'boolean' }, contentAssetType: 'video' } },
      },
      {
        name: '@webgal/plugin-steam',
        version: '0.1.0',
        commands: { callSteam: { autoNext: true, argSchema: { achievementId: 'string' } } },
      },
      { name: '@webgal/plugin-live2d', version: '0.1.0' },
      { name: '@webgal/plugin-flowchart', version: '0.1.0' },
      { name: '@webgal/plugin-gallery', version: '0.1.0' },
      { name: '@webgal/plugin-tips', version: '0.1.0' },
      { name: '@webgal/plugin-title-fx', version: '0.1.0' },
      { name: '@webgal/plugin-cloud-sync', version: '0.1.0' },
    ],
    shell: { live2d: true },
  });
  const envGameDir = process.env.WEBGAL_GAME_DIR;
  const envHirDir = process.env.WEBGAL_HIR_DIR;
  const envEntryScene = process.env.WEBGAL_ENTRY_SCENE;
  const envCacheFile = process.env.WEBGAL_CACHE_FILE;
  const envOutDir = process.env.WEBGAL_OUT_DIR;

  return {
    ...(envGameDir ? { publicDir: false } : {}),
    plugins: [
      react(),
      loadVersion(),
      Info(),
      webgal({
        gameDir: envGameDir ? resolve(envGameDir) : resolve('public/game'),
        ...(envHirDir ? { hirDir: resolve(envHirDir) } : {}),
        entryScene: envEntryScene ?? 'start.txt',
        presets: [fullPresetManifest],
        ...(envCacheFile ? { cacheFilePath: resolve(envCacheFile) } : {}),
      }),
      // @ts-ignore
      // visualizer(),
    ],
    resolve: {
      alias: {
        '@': resolve('src'),
      },
    },
    build: {
      ...(envOutDir ? { outDir: resolve(envOutDir), emptyOutDir: true } : {}),
      // sourcemap: true,
    },
  };
});
