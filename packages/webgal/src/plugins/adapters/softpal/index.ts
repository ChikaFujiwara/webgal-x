import type { IPluginRuntimeContext, WebGALPlugin } from '@webgal/compiler/plugin';
import { WebGAL } from '@/Core/WebGAL';

export interface ISoftpalStageOptions {
  /** Logical stage width in pixels (default: 1280). */
  stageWidth?: number;
  /** Logical stage height in pixels (default: 720). */
  stageHeight?: number;
  /** URL for optional Softpal animation catalog JSON (default: './game/softpal_anis.json'). */
  aniCatalogUrl?: string;
  /** URL for optional Softpal tips catalog JSON (default: './game/tips_catalog.json'). */
  tipsCatalogUrl?: string;
}

const DEFAULT_STAGE_W = 1280;
const DEFAULT_STAGE_H = 720;
const SLICE_KEY = 'softpalStage';

interface ISpAniOp {
  op: string;
  dx?: number;
  dy?: number;
  dz?: number;
  delta?: number;
  val?: number;
  ms?: number;
  ease?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  label?: number;
  col?: number;
  row?: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

interface ISpAniDef {
  ops: ISpAniOp[];
  labels: number[];
  mainStart: number;
}

interface ISpSpriteState {
  id: number;
  src: string;
  color: string;
  alpha: number; // 0..255
  x: number;
  y: number;
  z: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
  scaleX: number; // percentage (100 = 1.0)
  scaleY: number;
  rz: number; // Softpal rotation unit
  blend: number; // 0=normal, 1=add, 2=screen, 3=multiply
  blur: number;
  rect: string;
  visible: boolean;
  prio: number;
  anim?: string;
  animLoop?: boolean;
  animStartedAt?: number;
  animElapsedMs?: number;
  parentId?: number;
  childOx?: number;
  childOy?: number;
  mask?: string;
  maskX?: number;
  maskY?: number;
  maskInvert?: boolean;
}

interface ISpFlashState {
  color: string;
  inMs: number;
  outMs: number;
  alpha: number; // 0..255
  startedAt: number;
  done?: boolean;
}

interface ISpShakeState {
  id: number; // -1 = full stage
  amp: number;
  ms: number;
  mode: number;
  startedAt: number;
  done?: boolean;
}

interface ISpMovieState {
  id: number;
  src: string;
  blend: string;
  loop: boolean;
  x: number;
  y: number;
  scale: number;
}

interface ISpActionOp {
  op: number;
  args: number[];
}

interface ISpActionState {
  id: number;
  ops: ISpActionOp[];
  loop: boolean;
  startedAt: number;
  elapsedMs?: number;
  done?: boolean;
}

interface ISoftpalStageState {
  sprites: Record<string, ISpSpriteState>;
  pendingSprites: Record<string, ISpSpriteState> | null;
  nvlMode: boolean;
  flash: ISpFlashState | null;
  shake: ISpShakeState | null;
  movies: Record<string, ISpMovieState>;
  actions: ISpActionState[];
  unlockedTips: number[];
}

const DEFAULT_STATE = (): ISoftpalStageState => ({
  sprites: {},
  pendingSprites: null,
  nvlMode: false,
  flash: null,
  shake: null,
  movies: {},
  actions: [],
  unlockedTips: [],
});

const MASK_TRANS_FRAG = `
varying vec2 vTextureCoord;
uniform sampler2D uSampler;
uniform sampler2D uMask;
uniform float uProgress;
uniform float uFeather;

void main(void) {
  vec4 c = texture2D(uSampler, vTextureCoord);
  float m = texture2D(uMask, vTextureCoord).r;
  float edge = uProgress * (1.0 + uFeather * 2.0) - uFeather;
  float alpha = smoothstep(edge - uFeather, edge + uFeather, m);
  gl_FragColor = c * alpha;
}
`;

const SPRITE_ALPHA_MASK_FRAG = `
varying vec2 vTextureCoord;
uniform sampler2D uSampler;
uniform sampler2D uMask;
uniform float uInvert;

void main(void) {
  vec4 c = texture2D(uSampler, vTextureCoord);
  float m = texture2D(uMask, vTextureCoord).r;
  float a = mix(m, 1.0 - m, uInvert);
  gl_FragColor = c * a;
}
`;

function easeVal(t: number, mode: number): number {
  const x = Math.max(0, Math.min(1, t));
  if (mode === 1) return x * x; // ease-in
  if (mode === 2) return 1 - (1 - x) * (1 - x); // ease-out
  if (mode === 3) return x * x * (3 - 2 * x); // ease-in-out
  return x;
}

function parseHexColor(hex: string): number {
  const clean = (hex || '#000000').replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const v = parseInt(full, 16);
  return Number.isFinite(v) ? v & 0xffffff : 0;
}

function getPixiStage(): any {
  return (WebGAL as any)?.gameplay?.pixiStage ?? null;
}

function getPIXI(): any {
  return typeof window !== 'undefined' ? ((window as any).PIXI ?? null) : null;
}

function cloneSprites(src: Record<string, ISpSpriteState> | undefined, now: number, forSerialize: boolean): Record<string, ISpSpriteState> {
  const out: Record<string, ISpSpriteState> = {};
  if (!src) return out;
  for (const [k, v] of Object.entries(src)) {
    if (!v || typeof v !== 'object') continue;
    if (forSerialize && typeof v.src === 'string' && v.src.startsWith('__rt__:')) continue;
    const copy: ISpSpriteState = { ...v };
    if (forSerialize && copy.anim) {
      copy.animElapsedMs = Math.max(0, now - (copy.animStartedAt ?? now));
    } else if (!forSerialize && copy.anim && typeof copy.animElapsedMs === 'number') {
      copy.animStartedAt = now - Math.max(0, copy.animElapsedMs);
    }
    out[k] = copy;
  }
  return out;
}

function isFastSkip(): boolean {
  try {
    return Boolean((WebGAL as any)?.gameplay?.isFast ?? (window as any)?.WebGAL?.gameplay?.isFast);
  } catch {
    return false;
  }
}

function serializeState(state: ISoftpalStageState): ISoftpalStageState {
  const now = typeof performance !== 'undefined' ? performance.now() : 0;
  const activeActions: ISpActionState[] = [];
  if (Array.isArray(state.actions)) {
    for (const a of state.actions) {
      if (!a || a.done) continue;
      if (a.loop) {
        activeActions.push({
          ...a,
          elapsedMs: Math.max(0, now - (a.startedAt ?? now)),
        });
      }
    }
  }
  return {
    sprites: cloneSprites(state.sprites, now, true),
    pendingSprites: null,
    nvlMode: Boolean(state.nvlMode),
    flash: null, // transient flashes never replay on load
    shake: null,
    movies: { ...(state.movies || {}) },
    actions: activeActions,
    unlockedTips: Array.isArray(state.unlockedTips) ? [...state.unlockedTips] : [],
  };
}

function deserializeState(raw: unknown): ISoftpalStageState {
  const now = typeof performance !== 'undefined' ? performance.now() : 0;
  if (!raw || typeof raw !== 'object') return DEFAULT_STATE();
  const s = raw as Partial<ISoftpalStageState>;
  const actions: ISpActionState[] = [];
  if (Array.isArray(s.actions)) {
    for (const a of s.actions) {
      if (!a || typeof a !== 'object' || !Array.isArray(a.ops)) continue;
      actions.push({
        id: Number(a.id ?? 0),
        ops: a.ops,
        loop: Boolean(a.loop),
        startedAt: now - Math.max(0, Number(a.elapsedMs ?? 0)),
      });
    }
  }
  return {
    sprites: cloneSprites(s.sprites, now, false),
    pendingSprites: null,
    nvlMode: Boolean(s.nvlMode),
    flash: null,
    shake: null,
    movies: s.movies && typeof s.movies === 'object' ? { ...s.movies } : {},
    actions,
    unlockedTips: Array.isArray(s.unlockedTips) ? [...s.unlockedTips] : [],
  };
}

export const softpalStagePlugin = (options?: ISoftpalStageOptions): WebGALPlugin<ISoftpalStageState> => {
  const STAGE_W = options?.stageWidth ?? DEFAULT_STAGE_W;
  const STAGE_H = options?.stageHeight ?? DEFAULT_STAGE_H;
  const aniCatalogUrl = options?.aniCatalogUrl ?? './game/softpal_anis.json';
  const tipsCatalogUrl = options?.tipsCatalogUrl ?? './game/tips_catalog.json';
  let ctx: IPluginRuntimeContext<ISoftpalStageState> | null = null;
  let anisData: Record<string, ISpAniDef> = {};
  let tipsCatalog: Record<string, { id: number; title: string; thumb: string; image: string }> = {};
  let aniPromise: Promise<void> | null = null;
  let tipsPromise: Promise<void> | null = null;

  let rootLayer: any = null;
  let transitionSnapshot: any = null;
  let transitionFilter: any = null;
  let transitionStartAt = 0;
  let transitionMs = 0;
  let flashOverlay: any = null;
  let rafId: number | null = null;
  let lastShakedOffset = { x: 0, y: 0 };

  const spriteObjs = new Map<string, { obj: any; src: string; color: string; w: number; h: number }>();
  const movieObjs = new Map<string, { video: HTMLVideoElement; sprite: any; src: string }>();
  const textureCache = new Map<string, any>();
  const capturedTextures = new Map<string, any>();
  const blurCache = new Map<number, any>();
  const maskFilterCache = new Map<string, any>();

  let tipsOverlayEl: HTMLDivElement | null = null;
  let grandEdEl: HTMLDivElement | null = null;
  let keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  let waitClickCleanup: (() => void) | null = null;
  let waitClickResume: (() => void) | null = null;

  const disposeCapturedTexture = (key: string) => {
    const rt = capturedTextures.get(key);
    if (rt && !rt.destroyed) {
      try {
        rt.destroy(true);
      } catch {
        // ignore
      }
    }
    capturedTextures.delete(key);
  };

  const clearWaitClick = () => {
    if (waitClickCleanup) {
      waitClickCleanup();
      waitClickCleanup = null;
    }
    waitClickResume = null;
  };

  const ensureData = () => {
    if (!aniPromise) {
      aniPromise = fetch(aniCatalogUrl)
        .then((r) => (r.ok ? r.json() : {}))
        .then((j) => {
          anisData = j && typeof j === 'object' ? (j as Record<string, ISpAniDef>) : {};
        })
        .catch(() => {
          anisData = {};
        });
    }
    if (!tipsPromise) {
      tipsPromise = fetch(tipsCatalogUrl)
        .then((r) => (r.ok ? r.json() : {}))
        .then((j) => {
          tipsCatalog =
            j && typeof j === 'object'
              ? (j as Record<string, { id: number; title: string; thumb: string; image: string }>)
              : {};
        })
        .catch(() => {
          tipsCatalog = {};
        });
    }
  };

  const getState = (): ISoftpalStageState => {
    const st = ctx?.getState?.();
    if (!st || typeof st !== 'object') return DEFAULT_STATE();
    return {
      sprites: { ...(st.sprites || {}) },
      pendingSprites: st.pendingSprites ? { ...st.pendingSprites } : null,
      nvlMode: Boolean(st.nvlMode),
      flash: st.flash ? { ...st.flash } : null,
      shake: st.shake ? { ...st.shake } : null,
      movies: { ...(st.movies || {}) },
      actions: Array.isArray(st.actions) ? st.actions.map((a) => ({ ...a })) : [],
      unlockedTips: Array.isArray(st.unlockedTips) ? [...st.unlockedTips] : [],
    };
  };

  const getWorkingSprites = (st: ISoftpalStageState): Record<string, ISpSpriteState> => {
    if (!st.pendingSprites) {
      st.pendingSprites = { ...st.sprites };
    }
    return st.pendingSprites;
  };

  const getTexture = (url: string): any => {
    const PIXI = getPIXI();
    if (!PIXI?.Texture || !url) return null;
    const c = textureCache.get(url);
    if (c && !c.destroyed) return c;
    try {
      const t = PIXI.Texture.from(url);
      textureCache.set(url, t);
      return t;
    } catch {
      return null;
    }
  };

  const ensureRootLayer = (): any => {
    const ps = getPixiStage();
    const PIXI = getPIXI();
    const main = ps?.mainStageContainer;
    if (!ps || !PIXI || !main || main.destroyed) return null;
    if (!rootLayer || rootLayer.destroyed || rootLayer.parent !== main) {
      rootLayer = new PIXI.Container();
      rootLayer.sortableChildren = true;
      rootLayer.zIndex = 20;
      // Place above background container, below foreground effects
      const fgIdx = main.children.indexOf(ps.foregroundEffectsContainer);
      if (fgIdx >= 0) {
        main.addChildAt(rootLayer, fgIdx);
      } else {
        main.addChild(rootLayer);
      }
    }
    return rootLayer;
  };

  const makeSolidSprite = (PIXI: any, color: string, w: number, h: number): any => {
    const g = new PIXI.Graphics();
    g.beginFill(parseHexColor(color), 1);
    g.drawRect(0, 0, Math.max(1, w || STAGE_W), Math.max(1, h || STAGE_H));
    g.endFill();
    return g;
  };

  const applyAniOffset = (
    sp: ISpSpriteState,
    now: number,
  ): { dx: number; dy: number; dScale: number; dAlpha: number; dRz: number } => {
    if (!sp.anim) return { dx: 0, dy: 0, dScale: 0, dAlpha: 0, dRz: 0 };
    const def = anisData[sp.anim.toLowerCase()];
    if (!def || !def.ops?.length) return { dx: 0, dy: 0, dScale: 0, dAlpha: 0, dRz: 0 };
    const elapsed = Math.max(0, now - (sp.animStartedAt ?? now));
    let t = 0;
    let totalDur = 0;
    let dx = 0;
    let dy = 0;
    let dScale = 0;
    let dAlpha = 0;
    let dRz = 0;
    for (const op of def.ops) {
      if (op.op === 'wait' || op.op === 'waitSync') totalDur += Math.max(0, op.ms || 0);
      else if (op.op === 'move' || op.op === 'scale' || op.op === 'alpha' || op.op === 'rotate') {
        totalDur += Math.max(0, op.ms || 0);
      }
    }
    const targetT = sp.animLoop && totalDur > 0 ? elapsed % totalDur : elapsed;
    for (const op of def.ops) {
      if (t >= targetT) break;
      const ms = Math.max(1, op.ms || 0);
      const frac = op.ms && op.ms > 0 ? Math.min(1, Math.max(0, (targetT - t) / ms)) : 1;
      if (op.op === 'move') {
        dx += (op.dx || 0) * frac;
        dy += (op.dy || 0) * frac;
        t += op.ms || 0;
      } else if (op.op === 'scale') {
        dScale += (op.delta || 0) * frac;
        t += op.ms || 0;
      } else if (op.op === 'alpha') {
        dAlpha += (op.delta || 0) * frac;
        t += op.ms || 0;
      } else if (op.op === 'rotate') {
        dRz += (op.rz || 0) * frac;
        t += op.ms || 0;
      } else if (op.op === 'wait' || op.op === 'waitSync') {
        t += op.ms || 0;
      } else if (op.op === 'posAdd') {
        dx += op.dx || 0;
        dy += op.dy || 0;
      }
    }
    return { dx, dy, dScale, dAlpha, dRz };
  };

  const evalActionOffsets = (
    st: ISoftpalStageState,
    now: number,
  ): Map<string, { dx: number; dy: number; alphaOverride?: number; scaleXOff: number; scaleYOff: number; dRz: number; blurAdd: number }> => {
    const out = new Map<string, { dx: number; dy: number; alphaOverride?: number; scaleXOff: number; scaleYOff: number; dRz: number; blurAdd: number }>();
    const actions = st.actions;
    if (!actions?.length) return out;
    const fast = isFastSkip();
    const getAcc = (key: string) => {
      let acc = out.get(key);
      if (!acc) {
        acc = { dx: 0, dy: 0, scaleXOff: 0, scaleYOff: 0, dRz: 0, blurAdd: 0 };
        out.set(key, acc);
      }
      return acc;
    };
    const sprites = st.sprites || {};
    const opDuration = (op: number, a: number[]): number => {
      switch (op) {
        case 0x05: // ActionStraight [slot, sp, dx, dy, dz, ms]
        case 0x0e: // ActionDecele [slot, sp, dx, dy, dz, ms]
        case 0x0f: // ActionAccele [slot, sp, dx, dy, dz, ms]
        case 0x1d: // ActionStraight2 [slot, sp, dx, dy, dz, ms]
        case 0x11: // ActionShake2 [slot, sp, axis, amp, period, ms]
        case 0x2f: // ActionScaleXY [slot, sp, ease, dSx, dSy, ms]
          return Math.max(0, Number(a[5] ?? 0));
        case 0x06: // ActionMovepos [slot, sp, dx, dy, ms]
        case 0x07: // ActionShake [slot, sp, axis, amp, ms]
        case 0x14: // ActionScaleEx [slot, sp, ease, dScale, ms]
        case 0x23: // ActionPixelFx1
        case 0x25: // ActionPixelFx2
        case 0x2c: // ActionEaseAlpha [slot, sp, targetA, ease, ms]
          return Math.max(0, Number(a[4] ?? 0));
        case 0x08: // ActionAlpha [slot, sp, targetA, ms]
        case 0x0b: // ActionScale [slot, sp, dScale, ms]
          return Math.max(0, Number(a[3] ?? 0));
        case 0x09: // ActionWait [slot, ms]
          return Math.max(0, Number(a[1] ?? 0));
        case 0x0a: // ActionRotate [slot, sp, rx, ry, rz, ms] or [slot, sp, rx, rz, ms]
          return Math.max(0, Number(a.length >= 6 ? a[5] : a[4] ?? 0));
        case 0x2b: // ActionEaseMove [slot, sp, dx, dy, dz, ease, ms]
          return Math.max(0, Number(a[6] ?? 0));
        default:
          return 0;
      }
    };
    for (const act of actions) {
      if (!act?.ops?.length || act.done) continue;
      // Group ops into parallel Softpal tracks by slot (args[0]); each track runs sequentially from t=0!
      const tracks = new Map<number, ISpActionOp[]>();
      for (const item of act.ops) {
        if (item.op === 0x1e) {
          act.done = true;
          break;
        }
        const slot = Number(item.args?.[0] ?? 0);
        let arr = tracks.get(slot);
        if (!arr) {
          arr = [];
          tracks.set(slot, arr);
        }
        arr.push(item);
      }
      if (act.done) continue;
      let maxDur = 0;
      for (const arr of tracks.values()) {
        let d = 0;
        for (const item of arr) d += opDuration(item.op, item.args || []);
        if (d > maxDur) maxDur = d;
      }
      const elapsed = fast ? maxDur : Math.max(0, now - (act.startedAt ?? now));
      const targetT = act.loop && maxDur > 0 && !fast ? elapsed % maxDur : Math.min(elapsed, maxDur);
      const touched = new Set<string>();
      for (const arr of tracks.values()) {
        let t = 0;
        for (const item of arr) {
          const a = item.args || [];
          const dur = opDuration(item.op, a);
          const rawTarget = Number(a[1] ?? act.id);
          const spKey = sprites[String(rawTarget)] ? String(rawTarget) : String(act.id);
          if (item.op === 0x09) {
            t += dur;
            continue;
          }
          if (t > targetT && maxDur > 0) break;
          const rawFrac = dur > 0 ? Math.min(1, Math.max(0, (targetT - t) / dur)) : 1;
          const localT = targetT - t;
          touched.add(spKey);
          if (item.op === 0x05 || item.op === 0x1d) {
            const acc = getAcc(spKey);
            acc.dx += Number(a[2] ?? 0) * rawFrac;
            acc.dy += Number(a[3] ?? 0) * rawFrac;
          } else if (item.op === 0x06) {
            const dx = Number(a[2] ?? 0);
            const dy = Number(a[3] ?? 0);
            if (Math.abs(dx) < 4096 && Math.abs(dy) < 4096) {
              const acc = getAcc(spKey);
              acc.dx += dx * rawFrac;
              acc.dy += dy * rawFrac;
            }
          } else if (item.op === 0x0e) {
            const p = easeVal(rawFrac, 2);
            const acc = getAcc(spKey);
            acc.dx += Number(a[2] ?? 0) * p;
            acc.dy += Number(a[3] ?? 0) * p;
          } else if (item.op === 0x0f) {
            const p = easeVal(rawFrac, 1);
            const acc = getAcc(spKey);
            acc.dx += Number(a[2] ?? 0) * p;
            acc.dy += Number(a[3] ?? 0) * p;
          } else if (item.op === 0x2b) {
            const p = easeVal(rawFrac, Number(a[5] ?? 0));
            const acc = getAcc(spKey);
            acc.dx += Number(a[2] ?? 0) * p;
            acc.dy += Number(a[3] ?? 0) * p;
          } else if (item.op === 0x07) {
            if (dur > 0 && localT >= 0 && localT < dur && !fast) {
              const axis = Number(a[2] ?? 0);
              const amp = Math.min(80, Math.abs(Number(a[3] ?? 0)));
              const decay = 1 - localT / dur;
              const acc = getAcc(spKey);
              const jx = Math.sin(localT * 0.17) * Math.cos(localT * 0.29) * amp * decay;
              const jy = Math.cos(localT * 0.23) * Math.sin(localT * 0.13) * amp * decay;
              if (axis === 0 || axis === 1) acc.dx += jx;
              if (axis === 0 || axis === 2) acc.dy += jy;
            }
          } else if (item.op === 0x11) {
            if (dur > 0 && localT >= 0 && localT < dur && !fast) {
              const axis = Number(a[2] ?? 0);
              const amp = Math.min(80, Math.abs(Number(a[3] ?? 0)));
              const period = Math.max(8, Math.abs(Number(a[4] ?? 32)));
              const decay = 1 - localT / dur;
              const w = Math.sin((localT / period) * Math.PI * 2) * amp * decay;
              const acc = getAcc(spKey);
              if (axis === 0 || axis === 1) acc.dx += w;
              if (axis === 0 || axis === 2) acc.dy += w * 0.7;
            }
          } else if (item.op === 0x08) {
            // Softpal ActionAlpha: args[2] is relative delta (-255..+255)!
            const sp = sprites[spKey];
            const acc = getAcc(spKey);
            const curA = acc.alphaOverride !== undefined ? acc.alphaOverride : (sp?.alpha ?? 255);
            const deltaA = Number(a[2] ?? 0);
            acc.alphaOverride = Math.max(0, Math.min(255, curA + deltaA * rawFrac));
          } else if (item.op === 0x2c) {
            const p = easeVal(rawFrac, Number(a[3] ?? 0));
            const sp = sprites[spKey];
            const acc = getAcc(spKey);
            const curA = acc.alphaOverride !== undefined ? acc.alphaOverride : (sp?.alpha ?? 255);
            const deltaA = Number(a[2] ?? 0);
            acc.alphaOverride = Math.max(0, Math.min(255, curA + deltaA * p));
          } else if (item.op === 0x28) {
            const acc = getAcc(spKey);
            acc.alphaOverride = Math.max(0, Math.min(255, Number(a[2] ?? 255)));
          } else if (item.op === 0x0a) {
            const acc = getAcc(spKey);
            const rz = a.length >= 6 ? Number(a[4] ?? 0) : Number(a[3] ?? 0);
            acc.dRz += rz * rawFrac;
          } else if (item.op === 0x0b) {
            const dS = Number(a[2] ?? 0);
            const acc = getAcc(spKey);
            acc.scaleXOff += dS * rawFrac;
            acc.scaleYOff += dS * rawFrac;
          } else if (item.op === 0x14) {
            const p = easeVal(rawFrac, Number(a[2] ?? 0));
            const dS = Number(a[3] ?? 0);
            const acc = getAcc(spKey);
            acc.scaleXOff += dS * p;
            acc.scaleYOff += dS * p;
          } else if (item.op === 0x2f) {
            const p = easeVal(rawFrac, Number(a[2] ?? 0));
            const acc = getAcc(spKey);
            acc.scaleXOff += Number(a[3] ?? 0) * p;
            acc.scaleYOff += Number(a[4] ?? 0) * p;
          } else if (item.op === 0x23 || item.op === 0x25) {
            if (dur > 0 && localT >= 0 && localT < dur && !fast) {
              const acc = getAcc(spKey);
              acc.blurAdd += Math.sin(rawFrac * Math.PI) * 3;
            }
          }
          t += dur;
        }
      }
      if (!act.loop && (fast || elapsed >= maxDur)) {
        act.done = true;
        for (const k of touched) {
          const sp = sprites[k];
          const acc = out.get(k);
          if (!sp || !acc) continue;
          if (acc.alphaOverride !== undefined) sp.alpha = Math.round(acc.alphaOverride);
          if (acc.scaleXOff !== 0) sp.scaleX = Math.max(5, sp.scaleX + acc.scaleXOff);
          if (acc.scaleYOff !== 0) sp.scaleY = Math.max(5, sp.scaleY + acc.scaleYOff);
        }
      }
    }
    return out;
  };

  const syncSprites = (st: ISoftpalStageState, now: number) => {
    const layer = ensureRootLayer();
    const PIXI = getPIXI();
    if (!layer || !PIXI) return;

    const map = st.sprites || {};
    const actionMap = evalActionOffsets(st, now);
    // Destroy removed sprites
    for (const [k, entry] of Array.from(spriteObjs.entries())) {
      if (!map[k]) {
        if (entry.obj && !entry.obj.destroyed) entry.obj.destroy();
        spriteObjs.delete(k);
      }
    }

    // Topological pass so parents resolve position & alpha before children
    const resolved = new Map<string, { px: number; py: number; alpha: number; visible: boolean }>();
    const visiting = new Set<string>();

    const updateOne = (k: string) => {
      if (resolved.has(k) || visiting.has(k)) return;
      const sp = map[k];
      if (!sp) return;
      visiting.add(k);

      let parentTransform: { px: number; py: number; alpha: number; visible: boolean } | null = null;
      if (sp.parentId !== undefined && sp.parentId >= 0) {
        const pk = String(sp.parentId);
        if (map[pk] && pk !== k) {
          updateOne(pk);
          parentTransform = resolved.get(pk) ?? null;
        }
      }

      let entry = spriteObjs.get(k);
      const isRt = typeof sp.src === 'string' && sp.src.startsWith('__rt__:');
      const wantSolid = !sp.src;
      const needRecreate =
        !entry ||
        entry.obj.destroyed ||
        entry.obj.parent !== layer ||
        entry.src !== sp.src ||
        (wantSolid && (entry.color !== sp.color || entry.w !== sp.w || entry.h !== sp.h));

      if (needRecreate) {
        if (entry && entry.obj && !entry.obj.destroyed) entry.obj.destroy();
        let obj: any;
        if (wantSolid) {
          obj = makeSolidSprite(PIXI, sp.color, sp.w, sp.h);
        } else if (isRt) {
          const rt = capturedTextures.get(sp.src.slice(7));
          if (!rt || rt.destroyed) {
            visiting.delete(k);
            return;
          }
          obj = new PIXI.Sprite(rt);
        } else {
          const tex = getTexture(sp.src);
          if (!tex) {
            visiting.delete(k);
            return;
          }
          obj = new PIXI.Sprite(tex);
        }
        layer.addChild(obj);
        entry = { obj, src: sp.src, color: sp.color, w: sp.w, h: sp.h };
        spriteObjs.set(k, entry);
      }

      if (!entry) {
        visiting.delete(k);
        return;
      }
      const obj = entry.obj;
      const ani = applyAniOffset(sp, now);
      const act = actionMap.get(k);

      // Stand images (st*.webp) in Softpal are 2400x2048 centered at bottom/middle; auto-fit cleanly if unpositioned
      const isStand = sp.src.includes('/st') && !sp.src.includes('/face/');
      const rawScaleX = Math.max(5, (sp.scaleX || 100) + (act?.scaleXOff || 0));
      const rawScaleY = Math.max(5, (sp.scaleY || 100) + (act?.scaleYOff || 0));
      const aniMul = Math.max(0.05, 1 + ani.dScale / 100);
      let finalScaleX = (rawScaleX / 100) * aniMul;
      let finalScaleY = (rawScaleY / 100) * aniMul;

      if (isStand && obj.texture?.width > 1400 && Math.abs(sp.scaleX - 100) < 0.01) {
        const fit = 0.56;
        finalScaleX *= fit;
        finalScaleY *= fit;
      }

      let px = (sp.x || 0) + ani.dx + (act?.dx || 0);
      let py = (sp.y || 0) + ani.dy + (act?.dy || 0);
      if (parentTransform) {
        px = parentTransform.px + (sp.childOx || 0) + (sp.x || 0) + ani.dx + (act?.dx || 0);
        py = parentTransform.py + (sp.childOy || 0) + (sp.y || 0) + ani.dy + (act?.dy || 0);
      } else if (isStand && sp.x === 0 && sp.y === 0 && obj.texture?.width > 0) {
        px = (STAGE_W - obj.texture.width * finalScaleX) / 2 + ani.dx + (act?.dx || 0);
        py = STAGE_H - obj.texture.height * finalScaleY * 0.72 + ani.dy + (act?.dy || 0);
      }

      obj.position.set(px, py);
      obj.scale.set(finalScaleX, finalScaleY);
      if (obj.rotation !== undefined) {
        obj.rotation = ((sp.rz || 0) + ani.dRz + (act?.dRz || 0)) * ((Math.PI * 2) / 65536);
      }
      obj.zIndex = (sp.prio || 0) * 1000 + (sp.id || 0);
      const effAlpha = act?.alphaOverride !== undefined ? act.alphaOverride : (sp.alpha ?? 255);
      let finalAlpha = Math.max(0, Math.min(1, (effAlpha + ani.dAlpha) / 255));
      if (parentTransform) finalAlpha *= parentTransform.alpha;
      const finalVis = sp.visible !== false && finalAlpha > 0.002 && (parentTransform ? parentTransform.visible : true);
      obj.alpha = finalAlpha;
      obj.visible = finalVis;

      resolved.set(k, { px, py, alpha: finalAlpha, visible: finalVis });
      visiting.delete(k);

      if (obj.blendMode !== undefined && PIXI.BLEND_MODES) {
        if (sp.blend === 1) obj.blendMode = PIXI.BLEND_MODES.ADD ?? 1;
        else if (sp.blend === 2) obj.blendMode = PIXI.BLEND_MODES.SCREEN ?? 3;
        else if (sp.blend === 3) obj.blendMode = PIXI.BLEND_MODES.MULTIPLY ?? 2;
        else obj.blendMode = PIXI.BLEND_MODES.NORMAL ?? 0;
      }

      const filters: any[] = [];
      const effBlur = (sp.blur || 0) + (act?.blurAdd || 0);
      if (effBlur > 0.1 && PIXI.filters?.BlurFilter) {
        const bk = Math.round(Math.min(16, effBlur));
        let bf = blurCache.get(bk);
        if (!bf) {
          bf = new PIXI.filters.BlurFilter(bk);
          blurCache.set(bk, bf);
        }
        filters.push(bf);
      }
      if (sp.mask && PIXI.Filter) {
        const mk = `${sp.mask}|${sp.maskInvert ? 1 : 0}`;
        let mf = maskFilterCache.get(mk);
        if (!mf) {
          const mtex = getTexture(sp.mask);
          if (mtex) {
            mf = new PIXI.Filter(undefined, SPRITE_ALPHA_MASK_FRAG, {
              uMask: mtex,
              uInvert: sp.maskInvert ? 1.0 : 0.0,
            });
            maskFilterCache.set(mk, mf);
          }
        }
        if (mf) filters.push(mf);
      }
      if (filters.length > 0) {
        obj.filters = filters;
      } else if (obj.filters) {
        obj.filters = null;
      }
    };

    for (const k of Object.keys(map)) {
      updateOne(k);
    }
  };

  const syncMovies = (st: ISoftpalStageState) => {
    const layer = ensureRootLayer();
    const PIXI = getPIXI();
    if (!layer || !PIXI) return;

    const map = st.movies || {};
    for (const [k, entry] of Array.from(movieObjs.entries())) {
      if (!map[k] || map[k].src !== entry.src) {
        entry.video.pause();
        entry.video.removeAttribute('src');
        entry.video.load();
        if (entry.sprite && !entry.sprite.destroyed) entry.sprite.destroy();
        movieObjs.delete(k);
      }
    }

    for (const [k, mv] of Object.entries(map)) {
      if (!mv.src) continue;
      let entry = movieObjs.get(k);
      if (!entry) {
        const video = document.createElement('video');
        video.src = mv.src;
        video.muted = true;
        video.playsInline = true;
        video.loop = Boolean(mv.loop);
        video.autoplay = true;
        video.crossOrigin = 'anonymous';
        void video.play().catch(() => {});
        const tex = PIXI.Texture.from(video);
        const sprite = new PIXI.Sprite(tex);
        sprite.zIndex = 50000 + (mv.id || 0);
        if (mv.scale && mv.scale !== 100) {
          const sc = mv.scale / 100;
          sprite.scale.set(sc, sc);
          sprite.position.set(STAGE_W / 2, STAGE_H / 2);
          sprite.anchor.set(0.5, 0.5);
        } else {
          sprite.width = STAGE_W;
          sprite.height = STAGE_H;
        }
        sprite.blendMode =
          mv.blend === 'add'
            ? (PIXI.BLEND_MODES?.ADD ?? 1)
            : mv.blend === 'screen'
              ? (PIXI.BLEND_MODES?.SCREEN ?? 3)
              : (PIXI.BLEND_MODES?.NORMAL ?? 0);
        layer.addChild(sprite);
        entry = { video, sprite, src: mv.src };
        movieObjs.set(k, entry);
      }
    }
  };

  const syncTransition = (now: number) => {
    if (!transitionSnapshot || transitionSnapshot.destroyed) return;
    const elapsed = Math.max(0, now - transitionStartAt);
    if (isFastSkip() || transitionMs <= 0 || elapsed >= transitionMs) {
      transitionSnapshot.destroy();
      transitionSnapshot = null;
      transitionFilter = null;
      return;
    }
    const p = Math.max(0, Math.min(1, elapsed / transitionMs));
    if (transitionFilter) {
      transitionFilter.uniforms.uProgress = p;
    } else {
      transitionSnapshot.alpha = 1 - p;
    }
  };

  const syncFlashAndShake = (st: ISoftpalStageState, now: number) => {
    const ps = getPixiStage();
    const PIXI = getPIXI();
    if (!ps || !PIXI) return;
    const fast = isFastSkip();

    // Flash
    const fl = st.flash;
    if (!fl || fl.done || fast) {
      if (fl && fast) fl.done = true;
      if (flashOverlay && !flashOverlay.destroyed) flashOverlay.visible = false;
    } else {
      const elapsed = Math.max(0, now - fl.startedAt);
      const total = fl.inMs + fl.outMs;
      if (total <= 0 || elapsed >= total) {
        fl.done = true;
        if (flashOverlay && !flashOverlay.destroyed) flashOverlay.visible = false;
      } else {
        const curA =
          elapsed < fl.inMs
            ? (fl.alpha / 255) * (fl.inMs > 0 ? elapsed / fl.inMs : 1)
            : (fl.alpha / 255) * (fl.outMs > 0 ? 1 - (elapsed - fl.inMs) / fl.outMs : 0);
        const fg = ps.foregroundEffectsContainer;
        if (fg && !fg.destroyed) {
          if (!flashOverlay || flashOverlay.destroyed || flashOverlay.parent !== fg) {
            flashOverlay = new PIXI.Graphics();
            flashOverlay.zIndex = 99999;
            fg.addChild(flashOverlay);
          }
          flashOverlay.clear();
          flashOverlay.beginFill(parseHexColor(fl.color), Math.max(0, Math.min(1, curA)));
          flashOverlay.drawRect(0, 0, STAGE_W, STAGE_H);
          flashOverlay.endFill();
          flashOverlay.visible = curA > 0.004;
        }
      }
    }

    // Shake
    const main = ps.mainStageContainer;
    if (main && !main.destroyed) {
      const sk = st.shake;
      if (!sk || sk.done || fast || sk.amp <= 0 || sk.ms <= 0) {
        if (sk && fast) sk.done = true;
        if (lastShakedOffset.x !== 0 || lastShakedOffset.y !== 0) {
          main.position.x -= lastShakedOffset.x;
          main.position.y -= lastShakedOffset.y;
          lastShakedOffset = { x: 0, y: 0 };
        }
      } else {
        const elapsed = Math.max(0, now - sk.startedAt);
        if (elapsed >= sk.ms) {
          sk.done = true;
          main.position.x -= lastShakedOffset.x;
          main.position.y -= lastShakedOffset.y;
          lastShakedOffset = { x: 0, y: 0 };
        } else {
          const decay = 1 - elapsed / sk.ms;
          const ox = Math.sin(elapsed * 0.09) * sk.amp * decay;
          const oy = Math.cos(elapsed * 0.12) * sk.amp * 0.7 * decay;
          main.position.x += ox - lastShakedOffset.x;
          main.position.y += oy - lastShakedOffset.y;
          lastShakedOffset = { x: ox, y: oy };
        }
      }
    }
  };

  const syncNvl = (st: ISoftpalStageState) => {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('sp-nvl-mode', Boolean(st.nvlMode));
  };

  const showTipsList = () => {
    const st = getState();
    const ids = st.unlockedTips || [];
    if (ids.length === 0) return;
    if (tipsOverlayEl && tipsOverlayEl.style.display === 'flex') {
      tipsOverlayEl.style.display = 'none';
      return;
    }
    if (ids.length === 1) {
      showTipsModal(ids[0]);
      return;
    }
    if (!tipsOverlayEl) {
      tipsOverlayEl = document.createElement('div');
      tipsOverlayEl.id = 'sp-tips-overlay';
      tipsOverlayEl.style.cssText =
        'position:fixed;inset:0;z-index:9000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.72);backdrop-filter:blur(4px);cursor:pointer;';
      tipsOverlayEl.onclick = (ev) => {
        if (ev.target === tipsOverlayEl && tipsOverlayEl) tipsOverlayEl.style.display = 'none';
      };
      document.body.appendChild(tipsOverlayEl);
    }
    const latest = ids[ids.length - 1];
    const renderCard = (tid: number) => {
      const info = tipsCatalog[String(tid)];
      if (!info || !tipsOverlayEl) return;
      const itemsHtml = ids
        .slice()
        .reverse()
        .map((id) => {
          const it = tipsCatalog[String(id)];
          if (!it) return '';
          const active = id === tid ? 'background:#0284c7;color:#fff;' : 'background:#1e293b;color:#cbd5e1;';
          return `<button data-tip-id="${id}" style="border:none;border-radius:6px;padding:6px 10px;text-align:left;cursor:pointer;font-size:13px;${active}">${it.title}</button>`;
        })
        .join('');
      tipsOverlayEl.innerHTML = `<div style="max-width:92vw;max-height:88vh;background:#111827;border:2px solid #38bdf8;border-radius:12px;padding:12px;display:flex;gap:12px;box-shadow:0 20px 60px rgba(0,0,0,0.7);cursor:default;">
        <div style="width:200px;max-height:76vh;overflow-y:auto;display:flex;flex-direction:column;gap:6px;">${itemsHtml}</div>
        <div style="text-align:center;">
          <div style="color:#e0f2fe;font-size:18px;font-weight:700;margin-bottom:8px;">TIPS · ${info.title}</div>
          <img src="${info.image}" style="max-width:68vw;max-height:70vh;border-radius:6px;display:block;margin:0 auto;" />
          <div style="color:#94a3b8;font-size:12px;margin-top:8px;">按 T 或点击遮罩关闭</div>
        </div>
      </div>`;
      tipsOverlayEl.querySelectorAll('button[data-tip-id]').forEach((btn) => {
        (btn as HTMLButtonElement).onclick = (ev) => {
          ev.stopPropagation();
          renderCard(Number((btn as HTMLButtonElement).dataset.tipId));
        };
      });
    };
    renderCard(latest);
    tipsOverlayEl.style.display = 'flex';
  };

  const showTipsModal = (tipId: number) => {
    const info = tipsCatalog[String(tipId)];
    if (!info || !info.image) return;
    if (!tipsOverlayEl) {
      tipsOverlayEl = document.createElement('div');
      tipsOverlayEl.id = 'sp-tips-overlay';
      tipsOverlayEl.style.cssText =
        'position:fixed;inset:0;z-index:9000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.72);backdrop-filter:blur(4px);cursor:pointer;';
      tipsOverlayEl.onclick = () => {
        if (tipsOverlayEl) tipsOverlayEl.style.display = 'none';
      };
      document.body.appendChild(tipsOverlayEl);
    }
    tipsOverlayEl.innerHTML = `<div style="max-width:90vw;max-height:88vh;background:#111827;border:2px solid #38bdf8;border-radius:12px;padding:12px;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,0.7);">
      <div style="color:#e0f2fe;font-size:18px;font-weight:700;margin-bottom:8px;">TIPS · ${info.title}</div>
      <img src="${info.image}" style="max-width:82vw;max-height:74vh;border-radius:6px;display:block;margin:0 auto;" />
      <div style="color:#94a3b8;font-size:12px;margin-top:8px;">点击任意位置关闭</div>
    </div>`;
    tipsOverlayEl.style.display = 'flex';
  };

  const playGrandEd = (slides: string[], durationMs: number) => {
    if (typeof document === 'undefined') return;
    if (grandEdEl) grandEdEl.remove();
    grandEdEl = document.createElement('div');
    grandEdEl.id = 'sp-grand-ed';
    grandEdEl.style.cssText =
      'position:fixed;inset:0;z-index:8500;background:#000;overflow:hidden;display:flex;align-items:flex-start;justify-content:center;cursor:pointer;';
    const track = document.createElement('div');
    track.style.cssText = `display:flex;flex-direction:column;align-items:center;width:100%;transition:transform ${Math.max(5, durationMs / 1000)}s linear;transform:translateY(100vh);`;
    for (const s of slides) {
      const img = document.createElement('img');
      img.src = s;
      img.style.cssText = 'max-width:100%;width:1280px;display:block;';
      track.appendChild(img);
    }
    const hint = document.createElement('div');
    hint.textContent = '点击跳过 ED';
    hint.style.cssText = 'position:fixed;right:20px;bottom:20px;color:rgba(255,255,255,0.6);font-size:13px;';
    grandEdEl.appendChild(track);
    grandEdEl.appendChild(hint);
    grandEdEl.onclick = () => {
      grandEdEl?.remove();
      grandEdEl = null;
    };
    document.body.appendChild(grandEdEl);
    requestAnimationFrame(() => {
      track.style.transform = `translateY(-${Math.max(100, slides.length * 100)}%)`;
    });
    window.setTimeout(() => {
      grandEdEl?.remove();
      grandEdEl = null;
    }, Math.max(5000, durationMs));
  };

  const tick = () => {
    const now = performance.now();
    if (waitClickResume && isFastSkip()) {
      const res = waitClickResume;
      clearWaitClick();
      res();
    }
    const st = getState();
    syncSprites(st, now);
    syncMovies(st);
    syncTransition(now);
    syncFlashAndShake(st, now);
    syncNvl(st);
    rafId = requestAnimationFrame(tick);
  };

  const commitTransition = (st: ISoftpalStageState, ms: number, maskUrl: string) => {
    const ps = getPixiStage();
    const PIXI = getPIXI();
    if (!isFastSkip() && ps?.currentApp?.renderer && rootLayer && ms > 0 && !transitionSnapshot && PIXI?.RenderTexture) {
      try {
        const rt = PIXI.RenderTexture.create({ width: STAGE_W, height: STAGE_H });
        ps.currentApp.renderer.render(rootLayer, { renderTexture: rt });
        const snap = new PIXI.Sprite(rt);
        snap.zIndex = 90000;
        const fg = ps.foregroundEffectsContainer ?? rootLayer;
        fg.addChild(snap);
        if (maskUrl) {
          const mtex = getTexture(maskUrl);
          if (mtex && PIXI.Filter) {
            transitionFilter = new PIXI.Filter(undefined, MASK_TRANS_FRAG, {
              uMask: mtex,
              uProgress: 0,
              uFeather: 0.08,
            });
            snap.filters = [transitionFilter];
          }
        }
        transitionSnapshot = snap;
        transitionStartAt = performance.now();
        transitionMs = Math.min(2500, ms);
      } catch {
        // fallback to instant swap
      }
    }
    if (st.pendingSprites) {
      st.sprites = st.pendingSprites;
      st.pendingSprites = null;
    }
    ctx?.setState?.(st);
  };

  return {
    name: 'softpal-stage',
    stateSlice: {
      key: SLICE_KEY,
      initialState: DEFAULT_STATE,
      serialize: serializeState,
      deserialize: deserializeState,
    },
    setup(runtimeCtx) {
      ctx = runtimeCtx;
      ensureData();
      if (typeof window !== 'undefined' && rafId === null) {
        rafId = requestAnimationFrame(tick);
        // Expose lightweight debug / TIPS trigger hook
        (window as any).__spShowTips = showTipsModal;
        (window as any).__spShowTipsList = showTipsList;
        keydownHandler = (e: KeyboardEvent) => {
          const tag = (e.target as HTMLElement | null)?.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;
          if (e.key === 't' || e.key === 'T') {
            showTipsList();
          } else if (e.key === 'Escape' && tipsOverlayEl && tipsOverlayEl.style.display === 'flex') {
            tipsOverlayEl.style.display = 'none';
          }
        };
        window.addEventListener('keydown', keydownHandler);
      }
    },
    onBeforeForward() {
      clearWaitClick();
    },
    dispose() {
      clearWaitClick();
      if (keydownHandler) {
        window.removeEventListener('keydown', keydownHandler);
        keydownHandler = null;
      }
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (tipsOverlayEl) {
        tipsOverlayEl.remove();
        tipsOverlayEl = null;
      }
      if (grandEdEl) {
        grandEdEl.remove();
        grandEdEl = null;
      }
      for (const e of movieObjs.values()) {
        e.video.pause();
        e.video.removeAttribute('src');
      }
      movieObjs.clear();
      spriteObjs.clear();
      for (const k of Array.from(capturedTextures.keys())) {
        disposeCapturedTexture(k);
      }
    },
    commands: {
      spReset: {
        execute() {
          clearWaitClick();
          for (const k of Array.from(capturedTextures.keys())) {
            disposeCapturedTexture(k);
          }
          const st = DEFAULT_STATE();
          st.unlockedTips = getState().unlockedTips;
          if (grandEdEl) {
            grandEdEl.remove();
            grandEdEl = null;
          }
          ctx?.setState?.(st);
        },
      },
      spLoad: {
        execute(args) {
          const st = getState();
          const id = Number(args.id ?? 0);
          const work = getWorkingSprites(st);
          work[String(id)] = {
            id,
            src: String(args.src ?? ''),
            color: String(args.color ?? '#000000'),
            alpha: args.alpha !== undefined ? (Number(args.alpha) <= 1 ? Math.round(Number(args.alpha) * 255) : Number(args.alpha)) : 255,
            x: Number(args.x ?? 0),
            y: Number(args.y ?? 0),
            z: 0,
            cx: 0,
            cy: 0,
            w: Number(args.w ?? STAGE_W),
            h: Number(args.h ?? STAGE_H),
            scaleX: 100,
            scaleY: 100,
            rz: 0,
            blend: 0,
            blur: 0,
            rect: '',
            visible: true,
            prio: Number(args.prio ?? 0),
          };
          ctx?.setState?.(st);
        },
      },
      spProp: {
        execute(args) {
          const st = getState();
          const id = Number(args.id ?? 0);
          const work = getWorkingSprites(st);
          const key = String(id);
          const cur = work[key];
          if (!cur) return;
          const next = { ...cur };
          if (args.x !== undefined) next.x = Number(args.x);
          if (args.y !== undefined) next.y = Number(args.y);
          if (args.z !== undefined) next.z = Number(args.z);
          if (args.cx !== undefined) next.cx = Number(args.cx);
          if (args.cy !== undefined) next.cy = Number(args.cy);
          if (args.scaleX !== undefined) next.scaleX = Number(args.scaleX);
          if (args.scaleY !== undefined) next.scaleY = Number(args.scaleY);
          if (args.rz !== undefined) next.rz = Number(args.rz);
          if (args.alpha !== undefined) next.alpha = Number(args.alpha);
          if (args.color !== undefined) next.color = String(args.color);
          if (args.rect !== undefined) next.rect = String(args.rect);
          if (args.blend !== undefined) next.blend = Number(args.blend);
          if (args.blur !== undefined) next.blur = Number(args.blur);
          if (args.mask !== undefined) next.mask = String(args.mask);
          if (args.maskX !== undefined) next.maskX = Number(args.maskX);
          if (args.maskY !== undefined) next.maskY = Number(args.maskY);
          if (args.maskInvert !== undefined) next.maskInvert = Boolean(args.maskInvert);
          if (args.visible !== undefined) next.visible = Boolean(args.visible);
          if (args.prio !== undefined) next.prio = Number(args.prio);
          work[key] = next;
          ctx?.setState?.(st);
        },
      },
      spChild: {
        execute(args) {
          const st = getState();
          const parent = Number(args.parent ?? -1);
          const child = Number(args.child ?? -1);
          const ox = Number(args.ox ?? 0);
          const oy = Number(args.oy ?? 0);
          const work = getWorkingSprites(st);
          if (child < 0) {
            const pk = String(parent);
            if (work[pk]) {
              const next = { ...work[pk] };
              delete next.parentId;
              next.childOx = 0;
              next.childOy = 0;
              work[pk] = next;
              ctx?.setState?.(st);
            }
          } else {
            const ck = String(child);
            if (work[ck]) {
              work[ck] = { ...work[ck], parentId: parent, childOx: ox, childOy: oy };
              ctx?.setState?.(st);
            }
          }
        },
      },
      spBackbuffer: {
        execute(args) {
          const ps = getPixiStage();
          const PIXI = getPIXI();
          const id = Number(args.id ?? 0);
          if (!ps?.currentApp?.renderer || !rootLayer || !PIXI?.RenderTexture) return;
          const key = String(id);
          try {
            disposeCapturedTexture(key);
            const rt = PIXI.RenderTexture.create({ width: STAGE_W, height: STAGE_H });
            ps.currentApp.renderer.render(rootLayer, { renderTexture: rt });
            capturedTextures.set(key, rt);
            const st = getState();
            const work = getWorkingSprites(st);
            work[key] = {
              id,
              src: `__rt__:${key}`,
              color: '#000000',
              alpha: 255,
              x: 0,
              y: 0,
              z: 0,
              cx: 0,
              cy: 0,
              w: STAGE_W,
              h: STAGE_H,
              scaleX: 100,
              scaleY: 100,
              rz: 0,
              blend: 0,
              blur: 0,
              rect: '',
              visible: true,
              prio: 0,
            };
            ctx?.setState?.(st);
          } catch {
            // ignore WebGL capture failure
          }
        },
      },
      spBlit: {
        execute(args) {
          const ps = getPixiStage();
          const PIXI = getPIXI();
          if (!ps?.currentApp?.renderer || !PIXI?.RenderTexture || !PIXI?.Sprite) return;
          const dst = String(args.dst ?? 0);
          const src = String(args.src ?? 0);
          const srcEntry = spriteObjs.get(src);
          if (!srcEntry?.obj?.texture) return;
          try {
            const dx = Number(args.dx ?? 0);
            const dy = Number(args.dy ?? 0);
            const sx = Number(args.sx ?? 0);
            const sy = Number(args.sy ?? 0);
            const w = Number(args.w ?? STAGE_W) || STAGE_W;
            const h = Number(args.h ?? STAGE_H) || STAGE_H;
            let rt = capturedTextures.get(dst);
            if (!rt || rt.destroyed) {
              rt = PIXI.RenderTexture.create({ width: STAGE_W, height: STAGE_H });
              capturedTextures.set(dst, rt);
            }
            const baseTex = srcEntry.obj.texture.baseTexture;
            const frame = new PIXI.Rectangle(
              Math.max(0, sx),
              Math.max(0, sy),
              Math.max(1, Math.min(w, (baseTex?.width || w) - sx)),
              Math.max(1, Math.min(h, (baseTex?.height || h) - sy)),
            );
            const cropTex = new PIXI.Texture(baseTex, frame);
            const tmp = new PIXI.Sprite(cropTex);
            tmp.position.set(dx, dy);
            ps.currentApp.renderer.render(tmp, { renderTexture: rt, clear: false });
            tmp.destroy();
            cropTex.destroy(false);
            const st = getState();
            const work = getWorkingSprites(st);
            const idNum = Number(dst);
            work[dst] = {
              ...(work[dst] || {
                id: idNum,
                color: '#000000',
                alpha: 255,
                x: 0,
                y: 0,
                z: 0,
                cx: 0,
                cy: 0,
                w: STAGE_W,
                h: STAGE_H,
                scaleX: 100,
                scaleY: 100,
                rz: 0,
                blend: 0,
                blur: 0,
                rect: '',
                visible: true,
                prio: 0,
              }),
              src: `__rt__:${dst}`,
            };
            ctx?.setState?.(st);
          } catch {
            // ignore blit errors
          }
        },
      },
      spRenderTarget: {
        execute(args) {
          const ps = getPixiStage();
          const PIXI = getPIXI();
          if (!ps?.currentApp?.renderer || !PIXI?.RenderTexture || !PIXI?.Container) return;
          const dst = String(args.dst ?? 0);
          let srcs: number[] = [];
          try {
            const p = JSON.parse(String(args.srcs ?? '[]'));
            if (Array.isArray(p)) srcs = p.map(Number);
          } catch {
            srcs = [];
          }
          if (!srcs.length) return;
          try {
            disposeCapturedTexture(dst);
            const rt = PIXI.RenderTexture.create({ width: STAGE_W, height: STAGE_H });
            const group = new PIXI.Container();
            for (const sid of srcs) {
              const e = spriteObjs.get(String(sid));
              if (!e?.obj?.texture) continue;
              const copy = new PIXI.Sprite(e.obj.texture);
              copy.position.copyFrom(e.obj.position);
              copy.scale.copyFrom(e.obj.scale);
              copy.alpha = e.obj.alpha;
              group.addChild(copy);
            }
            ps.currentApp.renderer.render(group, { renderTexture: rt, clear: true });
            group.destroy({ children: true });
            capturedTextures.set(dst, rt);
            const st = getState();
            const work = getWorkingSprites(st);
            work[dst] = {
              id: Number(dst),
              src: `__rt__:${dst}`,
              color: '#000000',
              alpha: 255,
              x: 0,
              y: 0,
              z: 0,
              cx: 0,
              cy: 0,
              w: STAGE_W,
              h: STAGE_H,
              scaleX: 100,
              scaleY: 100,
              rz: 0,
              blend: 0,
              blur: 0,
              rect: '',
              visible: true,
              prio: 0,
            };
            ctx?.setState?.(st);
          } catch {
            // ignore render target errors
          }
        },
      },
      spCls: {
        execute(args) {
          const st = getState();
          const id = Number(args.id ?? -1);
          const work = getWorkingSprites(st);
          if (id < 0) {
            st.pendingSprites = {};
            for (const k of Array.from(capturedTextures.keys())) {
              disposeCapturedTexture(k);
            }
          } else {
            delete work[String(id)];
            disposeCapturedTexture(String(id));
          }
          ctx?.setState?.(st);
        },
      },
      spRun: {
        execute(args) {
          const st = getState();
          const ms = Number(args.ms ?? 0);
          const maskUrl = String(args.mask ?? '');
          commitTransition(st, ms, maskUrl);
        },
      },
      spAnime: {
        execute(args) {
          const st = getState();
          const id = Number(args.id ?? 0);
          const name = String(args.name ?? '');
          const work = getWorkingSprites(st);
          const key = String(id);
          if (!work[key]) return;
          work[key] = {
            ...work[key],
            anim: name || undefined,
            animLoop: Boolean(args.loop),
            animStartedAt: performance.now(),
          };
          st.sprites = { ...work };
          ctx?.setState?.(st);
        },
      },
      spAction: {
        execute(args) {
          const st = getState();
          const id = Number(args.id ?? 0);
          let ops: ISpActionOp[] = [];
          try {
            const parsed = JSON.parse(String(args.ops ?? '[]'));
            if (Array.isArray(parsed)) ops = parsed;
          } catch {
            ops = [];
          }
          if (!ops.length) return;
          if (ops.some((o) => o.op === 0x1e)) {
            st.actions = [];
            ctx?.setState?.(st);
            return;
          }
          st.actions = (st.actions || []).filter((a) => a.id !== id && !a.done);
          st.actions.push({
            id,
            ops,
            loop: Boolean(args.loop),
            startedAt: performance.now(),
          });
          ctx?.setState?.(st);
        },
      },
      spActionStop: {
        execute(args) {
          const st = getState();
          const id = Number(args.id ?? -1);
          if (id < 0) {
            st.actions = [];
          } else {
            st.actions = (st.actions || []).filter((a) => a.id !== id);
          }
          ctx?.setState?.(st);
        },
      },
      spWaitClick: {
        blockingInput: true,
        execute(_args, execCtx) {
          clearWaitClick();
          if (isFastSkip() || typeof window === 'undefined') {
            queueMicrotask(() => execCtx.resume());
            return;
          }
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            clearWaitClick();
            execCtx.resume();
          };
          const onPointer = (ev: PointerEvent) => {
            const target = ev.target as HTMLElement | null;
            if (target?.closest?.('button, [role="button"], a, input, select, textarea, [class*="ControlPanel"], [class*="Menu"], #sp-tips-overlay')) {
              return;
            }
            if (ev.button !== 0) return;
            finish();
          };
          const onKey = (ev: KeyboardEvent) => {
            if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Control') {
              const target = ev.target as HTMLElement | null;
              if (target?.closest?.('button, input, textarea, select')) return;
              finish();
            }
          };
          waitClickResume = finish;
          // Attach after current event tick so clicking the previous say doesn't immediately consume the pause
          const timer = window.setTimeout(() => {
            if (done) return;
            window.addEventListener('pointerdown', onPointer, true);
            window.addEventListener('keydown', onKey, true);
          }, 40);
          waitClickCleanup = () => {
            window.clearTimeout(timer);
            window.removeEventListener('pointerdown', onPointer, true);
            window.removeEventListener('keydown', onKey, true);
          };
        },
      },
      spMovie: {
        execute(args) {
          const st = getState();
          const id = Number(args.id ?? 90);
          const src = String(args.src ?? '');
          if (id < 0 || !src) {
            st.movies = {};
          } else {
            st.movies[String(id)] = {
              id,
              src,
              blend: String(args.blend ?? 'add'),
              loop: Boolean(args.loop),
              x: Number(args.x ?? 0),
              y: Number(args.y ?? 0),
              scale: Number(args.scale ?? 100),
            };
          }
          ctx?.setState?.(st);
        },
      },
      spShake: {
        execute(args) {
          const st = getState();
          const amp = Number(args.amp ?? 0);
          const ms = Number(args.ms ?? 0);
          st.shake =
            amp > 0 && ms > 0
              ? { id: Number(args.id ?? -1), amp, ms, mode: Number(args.mode ?? 0), startedAt: performance.now() }
              : null;
          ctx?.setState?.(st);
        },
      },
      spFlash: {
        execute(args) {
          const st = getState();
          st.flash = {
            color: String(args.color ?? '#ffffff'),
            inMs: Number(args.inMs ?? 120),
            outMs: Number(args.outMs ?? 250),
            alpha: Number(args.alpha ?? 255),
            startedAt: performance.now(),
          };
          ctx?.setState?.(st);
        },
      },
      spFx: {
        execute() {},
      },
      spNvl: {
        execute(args) {
          const st = getState();
          st.nvlMode = String(args.mode ?? 'adv') === 'nvl';
          ctx?.setState?.(st);
        },
      },
      spTipsUnlock: {
        execute(args) {
          const st = getState();
          const tid = Number(args.id ?? -1);
          if (tid >= 0 && !st.unlockedTips.includes(tid)) {
            st.unlockedTips.push(tid);
            ctx?.setState?.(st);
          }
        },
      },
      spGrandEd: {
        execute(args) {
          let slides: string[] = [];
          try {
            slides = JSON.parse(String(args.slides ?? '[]'));
          } catch {
            slides = [];
          }
          if (slides.length > 0) {
            playGrandEd(slides, Number(args.duration ?? 180000));
          }
        },
      },
    },
  };
};

export { softpalStageManifest } from './manifest';
