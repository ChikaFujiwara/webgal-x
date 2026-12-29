import type { WebGALPluginManifest } from '@webgal/compiler/plugin';

export const realliveStageManifest: WebGALPluginManifest = {
  name: 'reallive-stage',
  version: '1.2.0',
  commands: {
    rlToneCurve: {
      autoNext: true,
      argSchema: {
        target: 'string',
        curveId: 'number',
      },
    },
    rlTint: {
      autoNext: true,
      argSchema: {
        mode: 'string',
        color: 'string',
        alpha: 'number',
        duration: 'number',
      },
    },
    rlWindow: {
      autoNext: true,
      argSchema: {
        mode: 'string',
      },
    },
    rlScroll: {
      autoNext: true,
      argSchema: {
        target: 'string',
        fromX: 'number',
        fromY: 'number',
        toX: 'number',
        toY: 'number',
        duration: 'number',
        ease: 'string',
      },
    },
    rlWeather: {
      autoNext: true,
      argSchema: {
        type: 'string',
        intensity: 'number',
      },
    },
    rlGan: {
      autoNext: true,
      argSchema: {
        slot: 'string',
        gan: 'string',
        animIndex: 'number',
        x: 'number',
        y: 'number',
        loop: 'boolean',
        holdEnd: 'boolean',
        scale: 'number',
        alpha: 'number',
        blend: 'string',
      },
    },
    rlFlash: {
      autoNext: true,
      argSchema: {
        color: 'string',
        inMs: 'number',
        holdMs: 'number',
        outMs: 'number',
        alpha: 'number',
        count: 'number',
      },
    },
    rlZoom: {
      autoNext: true,
      argSchema: {
        scale: 'number',
        cx: 'number',
        cy: 'number',
        duration: 'number',
        returnMs: 'number',
      },
    },
    rlOverlay: {
      autoNext: true,
      argSchema: {
        slot: 'string',
        src: 'string',
        x: 'number',
        y: 'number',
        toX: 'number',
        toY: 'number',
        alpha: 'number',
        toAlpha: 'number',
        scale: 'number',
        toScale: 'number',
        fadeInMs: 'number',
        holdMs: 'number',
        fadeOutMs: 'number',
        duration: 'number',
        blend: 'string',
        clearOnEnd: 'boolean',
      },
    },
  },
};
