import type { WebGALPluginManifest } from '@webgal/compiler/plugin';

export const steamManifest: WebGALPluginManifest = {
  name: '@webgal/plugin-steam',
  version: '0.1.0',
  commands: {
    callSteam: {
      autoNext: true,
      argSchema: {
        achievementId: 'string',
      },
    },
  },
};
