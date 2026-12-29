import type { WebGALPluginManifest } from '@webgal/compiler/plugin';

export const lmStageManifest: WebGALPluginManifest = {
  name: 'lm-stage',
  version: '1.0.0',
  commands: {
    lmStageReset: {
      autoNext: true,
      argSchema: {},
    },
    lmLayerCreate: {
      autoNext: true,
      argSchema: {
        slot: 'string',
        src: 'string',
        w: 'number',
        h: 'number',
        alignX: 'string',
        alignY: 'string',
        x: 'number',
        y: 'number',
        priority: 'number',
        alpha: 'number',
        duration: 'number',
        isBg: 'boolean',
      },
    },
    lmLayerChange: {
      autoNext: true,
      argSchema: {
        slot: 'string',
        src: 'string',
        w: 'number',
        h: 'number',
        alpha: 'number',
        duration: 'number',
      },
    },
    lmLayerDelete: {
      autoNext: true,
      argSchema: {
        slot: 'string',
        duration: 'number',
      },
    },
    lmBox: {
      autoNext: true,
      argSchema: {
        slot: 'string',
        color: 'string',
        x: 'number',
        y: 'number',
        w: 'number',
        h: 'number',
        alpha: 'number',
        priority: 'number',
        duration: 'number',
      },
    },
    lmCaption: {
      autoNext: true,
      argSchema: {
        slot: 'string',
        text: 'string',
        x: 'number',
        y: 'number',
        w: 'number',
        h: 'number',
        fontSize: 'number',
        color: 'string',
        alpha: 'number',
        priority: 'number',
        align: 'string',
      },
    },
    lmCinema: {
      autoNext: true,
      argSchema: {
        slot: 'string',
        lcmId: 'string',
        x: 'number',
        y: 'number',
        alignX: 'string',
        alignY: 'string',
        priority: 'number',
        loop: 'boolean',
        duration: 'number',
      },
    },
    lmCinemaStop: {
      autoNext: true,
      argSchema: {
        slot: 'string',
      },
    },
    lmMovie: {
      autoNext: true,
      argSchema: {
        slot: 'string',
        src: 'string',
        loop: 'boolean',
        zoom: 'number',
        alignX: 'string',
        alignY: 'string',
        priority: 'number',
        alpha: 'number',
        blend: 'string',
      },
    },
    lmMovieStop: {
      autoNext: true,
      argSchema: {
        slot: 'string',
      },
    },
    lmSetProp: {
      autoNext: true,
      argSchema: {
        target: 'string',
        propId: 'number',
        value: 'string',
      },
    },
    lmMotion: {
      autoNext: true,
      argSchema: {
        target: 'string',
        propId: 'number',
        value: 'number',
        duration: 'number',
        ease: 'string',
      },
    },
    lmQuake: {
      autoNext: true,
      argSchema: {
        targets: 'string',
        x: 'number',
        y: 'number',
        duration: 'number',
        period: 'number',
      },
    },
    lmQuakeStop: {
      autoNext: true,
      argSchema: {
        duration: 'number',
      },
    },
    lmFlip: {
      autoNext: true,
      argSchema: {
        wipe: 'number',
        duration: 'number',
      },
    },
    lmAudioVol: {
      autoNext: true,
      argSchema: {
        channel: 'string',
        volume: 'number',
        duration: 'number',
      },
    },
    lmWaitPlay: {
      autoNext: true,
      argSchema: {
        target: 'string',
      },
    },
    lmMediaPlay: {
      autoNext: true,
      argSchema: {
        target: 'string',
        playing: 'boolean',
      },
    },
    lmTextbox: {
      autoNext: true,
      argSchema: {
        mode: 'string',
        visible: 'boolean',
        duration: 'number',
      },
    },
    lmInput: {
      blockingInput: true,
      argSchema: {
        varName: 'string',
        title: 'string',
        defaultValue: 'string',
      },
    },
  },
};
