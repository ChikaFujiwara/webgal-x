/**
 * Zero-browser-dependency build-time preset manifests for `vite-plugin-webgal`.
 */
import { defineWebGALBuildPreset } from '@webgal/compiler/plugin';
import {
  cloudSyncManifest,
  flowchartManifest,
  galleryManifest,
  live2dManifest,
  steamManifest,
  tipsManifest,
  titleFxManifest,
  videoManifest,
} from '../plugins/manifests';

export const minimalPresetManifest = defineWebGALBuildPreset({
  name: '@webgal/preset-minimal',
  version: '0.1.0',
  manifests: [],
  shell: {
    live2d: false,
  },
});

export const classic2DPresetManifest = defineWebGALBuildPreset({
  name: '@webgal/preset-classic-2d',
  version: '0.1.0',
  manifests: [
    videoManifest,
    flowchartManifest,
    galleryManifest,
    tipsManifest,
    titleFxManifest,
    cloudSyncManifest,
  ],
  shell: {
    live2d: false,
  },
});

export const fullPresetManifest = defineWebGALBuildPreset({
  name: '@webgal/preset-full',
  version: '0.1.0',
  presets: [classic2DPresetManifest],
  manifests: [live2dManifest, steamManifest],
  shell: {
    live2d: true,
  },
});
