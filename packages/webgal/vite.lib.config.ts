import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import loadVersion from 'vite-plugin-package-version';
import { resolve } from 'path';
import Info from 'unplugin-info/vite';

export default defineConfig({
  publicDir: false,
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
  plugins: [react(), loadVersion(), Info()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: resolve(__dirname, 'dist-lib'),
    emptyOutDir: true,
    lib: {
      entry: {
        index: resolve(__dirname, 'src/lib.tsx'),
        'plugins/manifests': resolve(__dirname, 'src/plugins/manifests.ts'),
        'plugins/video': resolve(__dirname, 'src/plugins/video/index.ts'),
        'plugins/live2d': resolve(__dirname, 'src/plugins/live2d/index.ts'),
        'plugins/spine': resolve(__dirname, 'src/plugins/spine/index.ts'),
        'plugins/flowchart': resolve(__dirname, 'src/plugins/flowchart/index.ts'),
        'plugins/gallery': resolve(__dirname, 'src/plugins/gallery/index.ts'),
        'plugins/tips': resolve(__dirname, 'src/plugins/tips/index.ts'),
        'plugins/title-fx': resolve(__dirname, 'src/plugins/title-fx/index.ts'),
        'plugins/cloud-sync': resolve(__dirname, 'src/plugins/cloud-sync/index.ts'),
        'plugins/steam': resolve(__dirname, 'src/plugins/steam/index.ts'),
        'presets/manifests': resolve(__dirname, 'src/presets/manifests.ts'),
        'presets/minimal': resolve(__dirname, 'src/presets/minimal.ts'),
        'presets/classic-2d': resolve(__dirname, 'src/presets/classic2d.ts'),
        'presets/full': resolve(__dirname, 'src/presets/full.ts'),
        'adapters/manifests': resolve(__dirname, 'src/plugins/adapters/manifests.ts'),
        'adapters/bgi': resolve(__dirname, 'src/plugins/adapters/bgi/index.ts'),
        'adapters/kagex': resolve(__dirname, 'src/plugins/adapters/kagex/index.ts'),
        'adapters/reallive': resolve(__dirname, 'src/plugins/adapters/reallive/index.ts'),
        'adapters/softpal': resolve(__dirname, 'src/plugins/adapters/softpal/index.ts'),
        'adapters/livemaker': resolve(__dirname, 'src/plugins/adapters/livemaker/index.ts'),
        'adapters/ffd': resolve(__dirname, 'src/plugins/adapters/ffd/index.ts'),
        'adapters/org': resolve(__dirname, 'src/plugins/adapters/org/index.ts'),
      },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.mjs`,
    },
    rollupOptions: {
      external: (id) => id === '@webgal/compiler' || id.startsWith('@webgal/compiler/'),
      output: {
        chunkFileNames: 'chunks/[name]-[hash].mjs',
        assetFileNames: (assetInfo) =>
          assetInfo.name && assetInfo.name.endsWith('.css') ? 'style.css' : 'assets/[name]-[hash][extname]',
      },
    },
  },
});
