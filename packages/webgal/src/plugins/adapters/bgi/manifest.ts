import type { WebGALPluginManifest } from '@webgal/compiler/plugin';

export const bgiStageManifest: WebGALPluginManifest = {
  name: 'bgi-stage',
  version: '1.1.0',
  commands: {
    bgiMask: {
      autoNext: true,
      argSchema: {
        target: 'string',
        mask: 'asset',
      },
    },
    bgiShake: {
      autoNext: true,
      argSchema: {
        target: 'string',
        amp: 'number',
        decayMs: 'number',
      },
    },
    bgiAnim: {
      autoNext: true,
      argSchema: {
        target: 'string',
        frames: 'string',
        loop: 'boolean',
      },
    },
    bgiPulse: {
      autoNext: true,
      argSchema: {
        target: 'string',
        periodMs: 'number',
        ampY: 'number',
        ampScale: 'number',
        fadeMs: 'number',
      },
    },
    bgiOnce: {
      autoNext: true,
      argSchema: {
        target: 'string',
        endImg: 'asset',
        durMs: 'number',
      },
    },
  },
};
