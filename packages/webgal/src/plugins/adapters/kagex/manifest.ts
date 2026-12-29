import type { WebGALPluginManifest } from '@webgal/compiler/plugin';

export const kagexStageManifest: WebGALPluginManifest = {
  name: 'kagex-stage',
  version: '1.0.0',
  commands: {
    kxCamera: {
      autoNext: true,
      argSchema: {
        x: 'number',
        y: 'number',
        zoom: 'number',
        duration: 'number',
        delay: 'number',
        ease: 'string',
        reset: 'boolean',
      },
    },
    kxQuake: {
      autoNext: true,
      argSchema: {
        hmax: 'number',
        vmax: 'number',
        duration: 'number',
        stop: 'boolean',
      },
    },
    kxLayer: {
      autoNext: true,
      argSchema: {
        slot: 'string',
        src: 'string',
        zOrder: 'number',
        x: 'number',
        y: 'number',
        scaleX: 'number',
        scaleY: 'number',
        rotate: 'number',
        originX: 'number',
        originY: 'number',
        alpha: 'number',
        clipX: 'number',
        blend: 'string',
        duration: 'number',
        delay: 'number',
        ease: 'string',
        action: 'string',
      },
    },
    kxFigureAction: {
      autoNext: true,
      argSchema: {
        target: 'string',
        action: 'string',
      },
    },
    kxRaster: {
      autoNext: true,
      argSchema: {
        amplitude: 'number',
        wavelength: 'number',
        speed: 'number',
        stop: 'boolean',
      },
    },
    kxStopAction: {
      autoNext: true,
      argSchema: {
        target: 'string',
      },
    },
    kxWaitAction: {
      autoNext: true,
      argSchema: {
        target: 'string',
        timeoutMs: 'number',
      },
    },
    kxReset: {
      autoNext: true,
      argSchema: {},
    },
  },
};
