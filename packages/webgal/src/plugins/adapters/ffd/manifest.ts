import type { WebGALPluginManifest } from '@webgal/compiler/plugin';

/**
 * Pure metadata manifest for the Littlewitch FFD System 5.010 stage plugin.
 * Zero browser / DOM / Pixi dependencies (imported by vite.config.ts).
 */
export const ffdStageManifest: WebGALPluginManifest = {
  name: 'ffd-stage',
  version: '1.0.0',
  commands: {
    ffdReset: {
      autoNext: true,
      argSchema: {
        mode: 'string', // 'all' | 'scene' | 'audio' | 'mode_on' | 'mode_off'
        keepAudio: 'boolean',
      },
    },
    ffdCreate: {
      autoNext: true,
      argSchema: {
        type: 'string', // node|window|outline|frame|image|color|balloon|text|effect|animation|mask|object
        name: 'string',
        data: 'string', // JSON-encoded properties
      },
    },
    ffdEnter: {
      autoNext: true,
      argSchema: {
        to: 'string',
        time: 'number',
        effect: 'string',
        step: 'string',
      },
    },
    ffdExit: {
      autoNext: true,
      argSchema: {
        to: 'string',
        time: 'number',
        effect: 'string',
        step: 'string',
      },
    },
    ffdDelete: {
      autoNext: true,
      argSchema: {
        to: 'string',
      },
    },
    ffdRename: {
      autoNext: true,
      argSchema: {
        oldName: 'string',
        newName: 'string',
      },
    },
    ffdAnimate: {
      autoNext: true,
      argSchema: {
        action: 'string', // Move|MoveShake|MoveBSpline|Zoom|Rotate|Opaque|Transform|Transit|UniversalTransit|SetDepth|SetSource|SetHitMode
        to: 'string',
        data: 'string', // JSON-encoded action parameters
      },
    },
    ffdRequest: {
      autoNext: true,
      argSchema: {
        to: 'string',
        order: 'string', // method name
        args: 'string', // JSON args
      },
    },
    ffdWaitDecor: {
      autoNext: true,
      argSchema: {
        to: 'string',
        action: 'string',
      },
    },
    ffdSelect: {
      blockingInput: true,
      argSchema: {
        choices: 'string', // JSON array of { target, x, y, text, visited, index }
        resultVar: 'string', // e.g. 'play_nSelectNumber'
      },
    },
    ffdAudio: {
      autoNext: true,
      argSchema: {
        op: 'string', // load|play|syncPlay|unsync|volume|pan|frequency|stop|clear
        channel: 'string',
        data: 'string', // JSON payload
      },
    },
    ffdEyecatch: {
      autoNext: true,
      argSchema: {
        type: 'string',
        number: 'number',
        bBlack: 'boolean',
        cBack: 'string',
        cBegin: 'string',
        cEnd: 'string',
      },
    },
    ffdDate: {
      autoNext: true,
      argSchema: {
        month: 'number',
        day: 'number',
        name: 'string',
        data: 'string',
      },
    },
  },
};
