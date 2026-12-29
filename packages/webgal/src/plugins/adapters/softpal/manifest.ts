import type { WebGALPluginManifest } from '@webgal/compiler/plugin';

export const softpalStageManifest: WebGALPluginManifest = {
  name: 'softpal-stage',
  version: '1.0.0',
  commands: {
    spReset: {
      autoNext: true,
      argSchema: {},
    },
    spLoad: {
      autoNext: true,
      argSchema: {
        id: 'number',
        src: 'string',
        color: 'string',
        alpha: 'number',
        x: 'number',
        y: 'number',
        w: 'number',
        h: 'number',
        prio: 'number',
      },
    },
    spProp: {
      autoNext: true,
      argSchema: {
        id: 'number',
        x: 'number',
        y: 'number',
        z: 'number',
        cx: 'number',
        cy: 'number',
        scaleX: 'number',
        scaleY: 'number',
        rz: 'number',
        alpha: 'number',
        color: 'string',
        rect: 'string',
        blend: 'number',
        blur: 'number',
        mask: 'string',
        maskX: 'number',
        maskY: 'number',
        maskInvert: 'boolean',
        visible: 'boolean',
        prio: 'number',
      },
    },
    spChild: {
      autoNext: true,
      argSchema: {
        parent: 'number',
        child: 'number',
        ox: 'number',
        oy: 'number',
      },
    },
    spBackbuffer: {
      autoNext: true,
      argSchema: {
        id: 'number',
      },
    },
    spBlit: {
      autoNext: true,
      argSchema: {
        dst: 'number',
        src: 'number',
        dx: 'number',
        dy: 'number',
        w: 'number',
        h: 'number',
        sx: 'number',
        sy: 'number',
      },
    },
    spRenderTarget: {
      autoNext: true,
      argSchema: {
        dst: 'number',
        srcs: 'string',
      },
    },
    spCls: {
      autoNext: true,
      argSchema: {
        id: 'number',
      },
    },
    spRun: {
      autoNext: true,
      argSchema: {
        type: 'number',
        ms: 'number',
        mask: 'string',
        id: 'number',
      },
    },
    spAnime: {
      autoNext: true,
      argSchema: {
        id: 'number',
        name: 'string',
        loop: 'boolean',
      },
    },
    spAction: {
      autoNext: true,
      argSchema: {
        id: 'number',
        ops: 'string',
        sync: 'boolean',
        loop: 'boolean',
      },
    },
    spActionStop: {
      autoNext: true,
      argSchema: {
        id: 'number',
      },
    },
    spWaitClick: {
      autoNext: false,
      blockingInput: true,
      argSchema: {},
    },
    spMovie: {
      autoNext: true,
      argSchema: {
        id: 'number',
        src: 'string',
        blend: 'string',
        loop: 'boolean',
        x: 'number',
        y: 'number',
        scale: 'number',
      },
    },
    spShake: {
      autoNext: true,
      argSchema: {
        id: 'number',
        amp: 'number',
        ms: 'number',
        mode: 'number',
      },
    },
    spFlash: {
      autoNext: true,
      argSchema: {
        color: 'string',
        inMs: 'number',
        outMs: 'number',
        alpha: 'number',
      },
    },
    spFx: {
      autoNext: true,
      argSchema: {
        mode: 'string',
        amp: 'number',
        speed: 'number',
      },
    },
    spNvl: {
      autoNext: true,
      argSchema: {
        mode: 'string',
      },
    },
    spTipsUnlock: {
      autoNext: true,
      argSchema: {
        id: 'number',
      },
    },
    spGrandEd: {
      autoNext: true,
      argSchema: {
        slides: 'string',
        bgm: 'string',
        duration: 'number',
      },
    },
  },
};
