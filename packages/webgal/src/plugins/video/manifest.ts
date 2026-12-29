import type { WebGALPluginManifest } from '@webgal/compiler/plugin';

export const videoManifest: WebGALPluginManifest = {
  name: '@webgal/plugin-video',
  version: '0.1.0',
  commands: {
    playVideo: {
      argSchema: {
        skipOff: 'boolean',
      },
      contentAssetType: 'video',
    },
  },
};
