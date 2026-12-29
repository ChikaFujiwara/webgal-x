import type { WebGALPluginManifest } from '@webgal/compiler/plugin';

/**
 * Pure build-time metadata manifest for Orange Light compatibility commands.
 * Must remain free of any browser / DOM / Pixi dependencies.
 */
export const orgBridgeManifest: WebGALPluginManifest = {
  name: 'org-bridge',
  version: '0.1.0',
  commands: {
    screenShake: {
      autoNext: true,
      argSchema: {
        x: 'number',
        y: 'number',
        duration: 'number',
      },
    },
    hotspotChoice: {
      blockingInput: true,
      argSchema: {
        spec: 'string',
      },
    },
  },
};
