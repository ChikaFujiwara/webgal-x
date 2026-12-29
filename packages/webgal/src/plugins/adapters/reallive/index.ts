import type { IPluginRuntimeContext, WebGALPlugin } from '@webgal/compiler/plugin';
import { WebGAL } from '@/Core/WebGAL';

export interface IRealLiveStageOptions {
  /** URL for optional RealLive tone curve JSON (default: './game/tonecurves.json'). */
  toneCurvesUrl?: string;
  /** URL for optional GAN animation catalog JSON (default: './game/gan_anims.json'). */
  ganAnimsUrl?: string;
}

export interface IRlToneCurveData {
  r: number[];
  g: number[];
  b: number[];
}

export interface IRlGanFrame {
  src: string;
  w: number;
  h: number;
  ox: number;
  oy: number;
  x: number;
  y: number;
  ms: number;
  alpha: number;
}

export interface IRlGanDef {
  g00: string;
  anims: IRlGanFrame[][];
}

export interface IRlTintState {
  mode: string; // 'none' | 'sepia' | 'mono' | 'dark' | 'color'
  color: string;
  alpha: number;
  duration: number;
}

export interface IRlScrollState {
  target: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  duration: number;
  ease: string;
  startedAt: number;
  elapsedMs?: number;
  done: boolean;
}

export interface IRlWeatherState {
  type: string; // 'none' | 'snow' | 'petals' | 'rain'
  intensity: number;
}

export interface IRlGanState {
  slot: string;
  gan: string;
  animIndex: number;
  x: number;
  y: number;
  loop: boolean;
  holdEnd: boolean;
  scale: number;
  alpha: number;
  blend: string;
  startedAt: number;
  elapsedMs?: number;
  done?: boolean;
}

export interface IRlFlashState {
  color: string;
  inMs: number;
  holdMs: number;
  outMs: number;
  alpha: number;
  count: number;
  startedAt: number;
  elapsedMs?: number;
  done?: boolean;
}

export interface IRlZoomState {
  scale: number;
  cx: number;
  cy: number;
  duration: number;
  returnMs: number;
  startedAt: number;
  elapsedMs?: number;
  done?: boolean;
}

export interface IRlOverlayState {
  slot: string;
  src: string;
  x: number;
  y: number;
  toX: number;
  toY: number;
  alpha: number;
  toAlpha: number;
  scale: number;
  toScale: number;
  fadeInMs: number;
  holdMs: number;
  fadeOutMs: number;
  duration: number;
  blend: string;
  clearOnEnd: boolean;
  startedAt: number;
  elapsedMs?: number;
  done?: boolean;
}

export interface IRealLiveStageState {
  toneCurves: Record<string, number>;
  tint: IRlTintState;
  windowMode: string; // 'adv' | 'nvl'
  scrolls: Record<string, IRlScrollState>;
  weather: IRlWeatherState;
  gans: Record<string, IRlGanState>;
  flash: IRlFlashState | null;
  zoom: IRlZoomState | null;
  overlays: Record<string, IRlOverlayState>;
}

const SLICE_KEY = 'realliveStage';
const DEFAULT_STATE: IRealLiveStageState = {
  toneCurves: {},
  tint: { mode: 'none', color: '#000000', alpha: 0, duration: 0 },
  windowMode: 'adv',
  scrolls: {},
  weather: { type: 'none', intensity: 0 },
  gans: {},
  flash: null,
  zoom: null,
  overlays: {},
};

const LUT_FRAG = `
varying vec2 vTextureCoord;
uniform sampler2D uSampler;
uniform sampler2D uLut;

void main(void) {
  vec4 c = texture2D(uSampler, vTextureCoord);
  if (c.a <= 0.001) {
    gl_FragColor = c;
    return;
  }
  vec3 rgb = c.rgb / c.a;
  float r = texture2D(uLut, vec2(clamp(rgb.r, 0.0, 1.0), 0.5)).r;
  float g = texture2D(uLut, vec2(clamp(rgb.g, 0.0, 1.0), 0.5)).g;
  float b = texture2D(uLut, vec2(clamp(rgb.b, 0.0, 1.0), 0.5)).b;
  gl_FragColor = vec4(vec3(r, g, b) * c.a, c.a);
}
`;

function easeValue(t: number, ease: string): number {
  const x = Math.max(0, Math.min(1, t));
  if (ease === 'easeOut') return 1 - (1 - x) * (1 - x);
  if (ease === 'easeIn') return x * x;
  if (ease === 'easeInOut') return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
  return x;
}

function getPixiStage(): any {
  return (WebGAL as any)?.gameplay?.pixiStage ?? null;
}

function getPIXI(): any {
  return typeof window !== 'undefined' ? ((window as any).PIXI ?? null) : null;
}

function parseHexColor(hex: string): number {
  const clean = (hex || '#000000').replace(/^#/, '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const v = parseInt(full, 16);
  return Number.isFinite(v) ? v & 0xffffff : 0;
}

function serializeState(state: IRealLiveStageState): IRealLiveStageState {
  const now = typeof performance !== 'undefined' ? performance.now() : 0;
  const scrolls: Record<string, IRlScrollState> = {};
  for (const [k, v] of Object.entries(state.scrolls)) {
    scrolls[k] = { ...v, elapsedMs: Math.max(0, now - (v.startedAt || now)) };
  }
  const gans: Record<string, IRlGanState> = {};
  for (const [k, v] of Object.entries(state.gans)) {
    gans[k] = { ...v, elapsedMs: Math.max(0, now - (v.startedAt || now)) };
  }
  const overlays: Record<string, IRlOverlayState> = {};
  for (const [k, v] of Object.entries(state.overlays)) {
    overlays[k] = { ...v, elapsedMs: Math.max(0, now - (v.startedAt || now)) };
  }
  const zoom = state.zoom
    ? { ...state.zoom, elapsedMs: Math.max(0, now - (state.zoom.startedAt || now)) }
    : null;
  return {
    ...state,
    scrolls,
    gans,
    overlays,
    flash: null, // Transient screen flashes should never replay on load
    zoom,
  };
}

function cloneState(raw: unknown): IRealLiveStageState {
  const now = typeof performance !== 'undefined' ? performance.now() : 0;
  const src = raw && typeof raw === 'object' ? (raw as Partial<IRealLiveStageState>) : {};
  const toneCurves: Record<string, number> = {};
  if (src.toneCurves && typeof src.toneCurves === 'object') {
    for (const [k, v] of Object.entries(src.toneCurves)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) toneCurves[k] = v;
    }
  }
  const tint: IRlTintState =
    src.tint && typeof src.tint === 'object'
      ? {
          mode: typeof src.tint.mode === 'string' ? src.tint.mode : 'none',
          color: typeof src.tint.color === 'string' ? src.tint.color : '#000000',
          alpha: typeof src.tint.alpha === 'number' ? src.tint.alpha : 0,
          duration: typeof src.tint.duration === 'number' ? src.tint.duration : 0,
        }
      : { ...DEFAULT_STATE.tint };
  const scrolls: Record<string, IRlScrollState> = {};
  if (src.scrolls && typeof src.scrolls === 'object') {
    for (const [k, v] of Object.entries(src.scrolls)) {
      if (v && typeof v === 'object') {
        const s = v as IRlScrollState;
        const elapsed = typeof s.elapsedMs === 'number' && Number.isFinite(s.elapsedMs) ? Math.max(0, s.elapsedMs) : undefined;
        scrolls[k] = {
          ...s,
          startedAt: elapsed !== undefined ? now - elapsed : typeof s.startedAt === 'number' ? s.startedAt : now,
        };
      }
    }
  }
  const gans: Record<string, IRlGanState> = {};
  if (src.gans && typeof src.gans === 'object') {
    for (const [k, v] of Object.entries(src.gans)) {
      if (v && typeof v === 'object' && typeof (v as IRlGanState).gan === 'string') {
        const g = v as IRlGanState;
        const elapsed = typeof g.elapsedMs === 'number' && Number.isFinite(g.elapsedMs) ? Math.max(0, g.elapsedMs) : undefined;
        gans[k] = {
          ...g,
          startedAt: elapsed !== undefined ? now - elapsed : typeof g.startedAt === 'number' ? g.startedAt : now,
        };
      }
    }
  }
  const overlays: Record<string, IRlOverlayState> = {};
  if (src.overlays && typeof src.overlays === 'object') {
    for (const [k, v] of Object.entries(src.overlays)) {
      if (v && typeof v === 'object' && typeof (v as IRlOverlayState).src === 'string') {
        const o = v as IRlOverlayState;
        const elapsed = typeof o.elapsedMs === 'number' && Number.isFinite(o.elapsedMs) ? Math.max(0, o.elapsedMs) : undefined;
        overlays[k] = {
          ...o,
          startedAt: elapsed !== undefined ? now - elapsed : typeof o.startedAt === 'number' ? o.startedAt : now,
        };
      }
    }
  }
  let flash: IRlFlashState | null = null;
  if (src.flash && typeof src.flash === 'object') {
    const fl = src.flash as IRlFlashState;
    flash = { ...fl, startedAt: typeof fl.startedAt === 'number' ? fl.startedAt : now };
  }
  let zoom: IRlZoomState | null = null;
  if (src.zoom && typeof src.zoom === 'object') {
    const zm = src.zoom as IRlZoomState;
    const elapsed = typeof zm.elapsedMs === 'number' && Number.isFinite(zm.elapsedMs) ? Math.max(0, zm.elapsedMs) : undefined;
    zoom = {
      ...zm,
      startedAt: elapsed !== undefined ? now - elapsed : typeof zm.startedAt === 'number' ? zm.startedAt : now,
    };
  }
  const weather: IRlWeatherState =
    src.weather && typeof src.weather === 'object'
      ? {
          type: typeof src.weather.type === 'string' ? src.weather.type : 'none',
          intensity: typeof src.weather.intensity === 'number' ? src.weather.intensity : 0,
        }
      : { ...DEFAULT_STATE.weather };
  return {
    toneCurves,
    tint,
    windowMode: src.windowMode === 'nvl' ? 'nvl' : 'adv',
    scrolls,
    weather,
    gans,
    flash,
    zoom,
    overlays,
  };
}

interface IWeatherParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  gfx: any;
}

export const realliveStagePlugin = (options?: IRealLiveStageOptions): WebGALPlugin<IRealLiveStageState> => {
  const toneCurvesUrl = options?.toneCurvesUrl ?? './game/tonecurves.json';
  const ganAnimsUrl = options?.ganAnimsUrl ?? './game/gan_anims.json';
  let runtimeCtx: IPluginRuntimeContext<IRealLiveStageState> | null = null;
  let curveData: Record<string, IRlToneCurveData> | null = null;
  let curvesPromise: Promise<void> | null = null;
  let ganData: Record<string, IRlGanDef> | null = null;
  let ganPromise: Promise<void> | null = null;

  const lutFilters = new Map<number, any>();
  const textureCache = new Map<string, any>();
  const ganSprites = new Map<string, any>();
  const overlaySprites = new Map<string, { sprite: any; src: string }>();

  let svgDefsEl: SVGSVGElement | null = null;
  let tintOverlay: any = null;
  let flashOverlay: any = null;
  let tintFilter: any = null;
  let weatherContainer: any = null;
  let weatherParticles: IWeatherParticle[] = [];
  let weatherType = 'none';
  let fxLayer: any = null;
  let rafId: number | null = null;
  const appliedFilters = new WeakMap<any, any>();
  let zoomRestored = true;

  const loadCurves = () => {
    if (curvesPromise) return curvesPromise;
    curvesPromise = fetch(toneCurvesUrl)
      .then((res) => (res.ok ? res.json() : {}))
      .then((json) => {
        curveData = json && typeof json === 'object' ? (json as Record<string, IRlToneCurveData>) : {};
        ensureSvgFilters();
      })
      .catch(() => {
        curveData = {};
      });
    return curvesPromise;
  };

  const loadGanData = () => {
    if (ganPromise) return ganPromise;
    ganPromise = fetch(ganAnimsUrl)
      .then((res) => (res.ok ? res.json() : {}))
      .then((json) => {
        ganData = json && typeof json === 'object' ? (json as Record<string, IRlGanDef>) : {};
      })
      .catch(() => {
        ganData = {};
      });
    return ganPromise;
  };

  const getTexture = (url: string): any => {
    const PIXI = getPIXI();
    if (!PIXI?.Texture || !url) return null;
    const cached = textureCache.get(url);
    if (cached && !cached.destroyed) return cached;
    try {
      const tex = PIXI.Texture.from(url);
      textureCache.set(url, tex);
      return tex;
    } catch {
      return null;
    }
  };

  const ensureFxLayer = (pixiStage: any, PIXI: any): any => {
    const fg = pixiStage?.foregroundEffectsContainer;
    if (!fg || fg.destroyed) return null;
    if (!fxLayer || fxLayer.destroyed || fxLayer.parent !== fg) {
      fxLayer = new PIXI.Container();
      fxLayer.sortableChildren = true;
      fg.addChild(fxLayer);
    }
    return fxLayer;
  };

  const ensureSvgFilters = () => {
    if (!curveData || typeof document === 'undefined') return;
    if (!svgDefsEl) {
      svgDefsEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svgDefsEl.setAttribute('width', '0');
      svgDefsEl.setAttribute('height', '0');
      svgDefsEl.style.position = 'absolute';
      svgDefsEl.style.pointerEvents = 'none';
      svgDefsEl.id = 'rl-tonecurve-svg-defs';
      const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
      for (const [id, data] of Object.entries(curveData)) {
        const filter = document.createElementNS('http://www.w3.org/2000/svg', 'filter');
        filter.setAttribute('id', `rl-tc-${id}`);
        filter.setAttribute('color-interpolation-filters', 'sRGB');
        const ct = document.createElementNS('http://www.w3.org/2000/svg', 'feComponentTransfer');
        const addFn = (tag: string, arr: number[]) => {
          const fn = document.createElementNS('http://www.w3.org/2000/svg', tag);
          fn.setAttribute('type', 'table');
          const pts: string[] = [];
          for (let i = 0; i <= 32; i++) {
            const idx = Math.min(255, Math.round((i / 32) * 255));
            pts.push(((arr[idx] ?? idx) / 255).toFixed(4));
          }
          fn.setAttribute('tableValues', pts.join(' '));
          ct.appendChild(fn);
        };
        addFn('feFuncR', data.r);
        addFn('feFuncG', data.g);
        addFn('feFuncB', data.b);
        filter.appendChild(ct);
        defs.appendChild(filter);
      }
      svgDefsEl.appendChild(defs);
      document.body.appendChild(svgDefsEl);
    }
  };

  const getLutFilter = (curveId: number): any => {
    if (!curveData || !curveId) return null;
    const cached = lutFilters.get(curveId);
    if (cached) return cached;
    const data = curveData[String(curveId)];
    const PIXI = getPIXI();
    if (!data || !PIXI?.BaseTexture || !PIXI?.Filter) return null;
    const buf = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      buf[i * 4] = data.r[i] ?? i;
      buf[i * 4 + 1] = data.g[i] ?? i;
      buf[i * 4 + 2] = data.b[i] ?? i;
      buf[i * 4 + 3] = 255;
    }
    const baseTex = PIXI.BaseTexture.fromBuffer(buf, 256, 1);
    baseTex.scaleMode = PIXI.SCALE_MODES?.LINEAR ?? 1;
    const tex = new PIXI.Texture(baseTex);
    const filter = new PIXI.Filter(undefined, LUT_FRAG, { uLut: tex });
    lutFilters.set(curveId, filter);
    return filter;
  };

  const getState = (): IRealLiveStageState => {
    return cloneState(runtimeCtx?.getState?.());
  };

  const findContainer = (pixiStage: any, target: string): any => {
    if (!pixiStage) return null;
    if (target === 'stage-main') return pixiStage.mainStageContainer;
    if (target === 'bg-main') return pixiStage.backgroundContainer;
    const fig = (pixiStage.figureObjects ?? []).find((o: any) => o.key === target && !o.isExiting);
    if (fig?.pixiContainer) return fig.pixiContainer;
    const bg = (pixiStage.backgroundObjects ?? []).find((o: any) => o.key === target);
    if (bg?.pixiContainer) return bg.pixiContainer;
    return null;
  };

  const syncToneCurves = (state: IRealLiveStageState) => {
    const pixiStage = getPixiStage();
    if (pixiStage) {
      const targets = new Set<string>(Object.keys(state.toneCurves));
      for (const o of pixiStage.figureObjects ?? []) {
        if (o?.key) targets.add(o.key);
      }
      for (const key of targets) {
        const container = findContainer(pixiStage, key);
        if (!container || container.destroyed) continue;
        const curveId = state.toneCurves[key] ?? 0;
        const desired = curveId > 0 ? getLutFilter(curveId) : null;
        const prev = appliedFilters.get(container) ?? null;
        if (prev === desired) continue;
        const cur: any[] = Array.isArray(container.filters) ? [...container.filters] : [];
        const cleaned = prev ? cur.filter((f) => f !== prev) : cur;
        if (desired) cleaned.push(desired);
        container.filters = cleaned.length > 0 ? cleaned : null;
        if (desired) appliedFilters.set(container, desired);
        else appliedFilters.delete(container);
      }
    }

    const miniCurve = state.toneCurves['miniAvatar'] ?? 0;
    const imgs = document.querySelectorAll<HTMLImageElement>('img[class*="miniAvatar"], .miniAvatarContainer img');
    imgs.forEach((img) => {
      if (miniCurve > 0 && curveData?.[String(miniCurve)]) {
        img.style.filter = `url(#rl-tc-${miniCurve})`;
      } else {
        img.style.filter = '';
      }
    });
  };

  const syncTint = (state: IRealLiveStageState) => {
    const pixiStage = getPixiStage();
    const PIXI = getPIXI();
    if (!pixiStage || !PIXI) return;

    const main = pixiStage.mainStageContainer;
    const layer = ensureFxLayer(pixiStage, PIXI);
    const { mode, color, alpha } = state.tint;

    if (main && !main.destroyed) {
      if (mode === 'sepia' || mode === 'mono') {
        if (!tintFilter && PIXI.ColorMatrixFilter) {
          tintFilter = new PIXI.ColorMatrixFilter();
        }
        if (tintFilter) {
          tintFilter.reset();
          if (mode === 'sepia') tintFilter.sepia(false);
          else tintFilter.desaturate();
          const cur: any[] = Array.isArray(main.filters) ? [...main.filters] : [];
          if (!cur.includes(tintFilter)) {
            main.filters = [...cur, tintFilter];
          }
        }
      } else if (tintFilter) {
        const cur: any[] = Array.isArray(main.filters) ? main.filters : [];
        const next = cur.filter((f) => f !== tintFilter);
        main.filters = next.length > 0 ? next : null;
      }
    }

    if (layer && !layer.destroyed) {
      const needOverlay = (mode === 'dark' || mode === 'color') && alpha > 0.001;
      if (needOverlay) {
        const w = pixiStage.stageWidth || 800;
        const h = pixiStage.stageHeight || 600;
        if (!tintOverlay || tintOverlay.destroyed) {
          tintOverlay = new PIXI.Graphics();
          tintOverlay.zIndex = 5;
          layer.addChild(tintOverlay);
        }
        tintOverlay.clear();
        tintOverlay.beginFill(parseHexColor(mode === 'dark' ? '#000000' : color), Math.max(0, Math.min(1, alpha)));
        tintOverlay.drawRect(0, 0, w, h);
        tintOverlay.endFill();
        tintOverlay.visible = true;
      } else if (tintOverlay && !tintOverlay.destroyed) {
        tintOverlay.visible = false;
      }
    }
  };

  const syncFlash = (state: IRealLiveStageState, now: number) => {
    const pixiStage = getPixiStage();
    const PIXI = getPIXI();
    if (!pixiStage || !PIXI) return;
    const layer = ensureFxLayer(pixiStage, PIXI);
    if (!layer) return;

    const fl = state.flash;
    if (!fl || fl.done) {
      if (flashOverlay && !flashOverlay.destroyed) flashOverlay.visible = false;
      return;
    }

    const cycle = Math.max(1, fl.inMs + fl.holdMs + fl.outMs);
    const total = cycle * Math.max(1, fl.count || 1);
    const elapsed = Math.max(0, now - fl.startedAt);
    if (elapsed >= total) {
      fl.done = true;
      if (flashOverlay && !flashOverlay.destroyed) flashOverlay.visible = false;
      return;
    }

    const t = elapsed % cycle;
    let curA = 0;
    if (t < fl.inMs) {
      curA = fl.inMs > 0 ? fl.alpha * (t / fl.inMs) : fl.alpha;
    } else if (t < fl.inMs + fl.holdMs) {
      curA = fl.alpha;
    } else {
      const rem = t - fl.inMs - fl.holdMs;
      curA = fl.outMs > 0 ? fl.alpha * (1 - rem / fl.outMs) : 0;
    }

    const w = pixiStage.stageWidth || 800;
    const h = pixiStage.stageHeight || 600;
    if (!flashOverlay || flashOverlay.destroyed) {
      flashOverlay = new PIXI.Graphics();
      flashOverlay.zIndex = 200;
      layer.addChild(flashOverlay);
    }
    flashOverlay.clear();
    flashOverlay.beginFill(parseHexColor(fl.color), Math.max(0, Math.min(1, curA)));
    flashOverlay.drawRect(0, 0, w, h);
    flashOverlay.endFill();
    flashOverlay.visible = curA > 0.002;
  };

  const syncZoom = (state: IRealLiveStageState, now: number) => {
    const pixiStage = getPixiStage();
    const main = pixiStage?.mainStageContainer;
    if (!main || main.destroyed) return;
    const w = pixiStage.stageWidth || 800;
    const h = pixiStage.stageHeight || 600;
    const zm = state.zoom;

    if (!zm || (Math.abs(zm.scale - 1) < 0.001 && zm.returnMs <= 0)) {
      if (!zoomRestored) {
        main.scale.set(1, 1);
        main.position.set(0, 0);
        zoomRestored = true;
      }
      return;
    }

    const elapsed = Math.max(0, now - zm.startedAt);
    let curScale = zm.scale;
    if (zm.duration > 0 && elapsed < zm.duration) {
      curScale = 1 + (zm.scale - 1) * easeValue(elapsed / zm.duration, 'easeOut');
    } else if (zm.returnMs > 0) {
      const retElapsed = elapsed - zm.duration;
      if (retElapsed < zm.returnMs) {
        curScale = zm.scale + (1 - zm.scale) * easeValue(retElapsed / zm.returnMs, 'easeInOut');
      } else {
        curScale = 1;
        zm.done = true;
      }
    }

    if (Math.abs(curScale - 1) < 0.001 && zm.done) {
      main.scale.set(1, 1);
      main.position.set(0, 0);
      zoomRestored = true;
      return;
    }

    const cx = Number.isFinite(zm.cx) ? zm.cx : w / 2;
    const cy = Number.isFinite(zm.cy) ? zm.cy : h / 2;
    main.scale.set(curScale, curScale);
    main.position.set(cx * (1 - curScale), cy * (1 - curScale));
    zoomRestored = false;
  };

  const syncGans = (state: IRealLiveStageState, now: number) => {
    const pixiStage = getPixiStage();
    const PIXI = getPIXI();
    if (!pixiStage || !PIXI || !ganData) return;
    const layer = ensureFxLayer(pixiStage, PIXI);
    if (!layer) return;

    // Remove stale sprites
    for (const [slot, sp] of Array.from(ganSprites.entries())) {
      if (!state.gans[slot]) {
        if (sp && !sp.destroyed) sp.destroy();
        ganSprites.delete(slot);
      }
    }

    for (const [slot, gs] of Object.entries(state.gans)) {
      const def = ganData[gs.gan.toLowerCase()];
      if (!def || !def.anims.length) continue;
      const frames = def.anims[Math.min(def.anims.length - 1, Math.max(0, gs.animIndex || 0))];
      if (!frames || !frames.length) continue;

      const totalMs = frames.reduce((acc, f) => acc + Math.max(1, f.ms), 0);
      const rawElapsed = Math.max(0, now - gs.startedAt);
      let frame: IRlGanFrame | null = null;
      if (rawElapsed >= totalMs && !gs.loop) {
        if (gs.holdEnd) {
          frame = frames[frames.length - 1];
        } else {
          const sp = ganSprites.get(slot);
          if (sp && !sp.destroyed) sp.visible = false;
          gs.done = true;
          continue;
        }
      } else {
        const t = totalMs > 0 ? rawElapsed % totalMs : 0;
        let acc = 0;
        for (const f of frames) {
          acc += Math.max(1, f.ms);
          if (t < acc) {
            frame = f;
            break;
          }
        }
        if (!frame) frame = frames[frames.length - 1];
      }

      const tex = getTexture(frame.src);
      if (!tex) continue;
      let sp = ganSprites.get(slot);
      if (!sp || sp.destroyed || sp.parent !== layer) {
        sp = new PIXI.Sprite(tex);
        sp.zIndex = 60;
        layer.addChild(sp);
        ganSprites.set(slot, sp);
      } else if (sp.texture !== tex) {
        sp.texture = tex;
      }
      sp.visible = true;
      sp.blendMode = gs.blend === 'add' ? (PIXI.BLEND_MODES?.ADD ?? 1) : (PIXI.BLEND_MODES?.NORMAL ?? 0);
      const sc = gs.scale || 1;
      sp.scale.set(sc, sc);
      sp.position.set(
        (gs.x || 0) + (frame.x || 0) - (frame.ox || 0) * sc,
        (gs.y || 0) + (frame.y || 0) - (frame.oy || 0) * sc,
      );
      sp.alpha = Math.max(0, Math.min(1, ((frame.alpha ?? 255) / 255) * (gs.alpha ?? 1)));
    }
  };

  const syncOverlays = (state: IRealLiveStageState, now: number) => {
    const pixiStage = getPixiStage();
    const PIXI = getPIXI();
    if (!pixiStage || !PIXI) return;
    const layer = ensureFxLayer(pixiStage, PIXI);
    if (!layer) return;

    for (const [slot, entry] of Array.from(overlaySprites.entries())) {
      if (!state.overlays[slot]) {
        if (entry.sprite && !entry.sprite.destroyed) entry.sprite.destroy();
        overlaySprites.delete(slot);
      }
    }

    for (const [slot, ov] of Object.entries(state.overlays)) {
      const tex = getTexture(ov.src);
      if (!tex) continue;
      let entry = overlaySprites.get(slot);
      if (!entry || entry.sprite.destroyed || entry.sprite.parent !== layer) {
        const sp = new PIXI.Sprite(tex);
        sp.zIndex = 40;
        layer.addChild(sp);
        entry = { sprite: sp, src: ov.src };
        overlaySprites.set(slot, entry);
      } else if (entry.src !== ov.src) {
        entry.sprite.texture = tex;
        entry.src = ov.src;
      }

      const sp = entry.sprite;
      const elapsed = Math.max(0, now - ov.startedAt);
      const moveDur = Math.max(0, ov.duration || 0);
      const totalEnv = (ov.fadeInMs || 0) + (ov.holdMs || 0) + (ov.fadeOutMs || 0);
      const totalDur = Math.max(moveDur, totalEnv);

      if (totalDur > 0 && elapsed >= totalDur && ov.clearOnEnd) {
        sp.visible = false;
        ov.done = true;
        continue;
      }

      const k = moveDur > 0 ? Math.min(1, elapsed / moveDur) : 1;
      sp.position.set(ov.x + (ov.toX - ov.x) * k, ov.y + (ov.toY - ov.y) * k);
      const curScale = (ov.scale || 1) + ((ov.toScale || ov.scale || 1) - (ov.scale || 1)) * k;
      sp.scale.set(curScale, curScale);
      sp.blendMode = ov.blend === 'add' ? (PIXI.BLEND_MODES?.ADD ?? 1) : (PIXI.BLEND_MODES?.NORMAL ?? 0);

      let a = ov.alpha + (ov.toAlpha - ov.alpha) * k;
      if (totalEnv > 0) {
        if (elapsed < ov.fadeInMs) {
          a *= ov.fadeInMs > 0 ? elapsed / ov.fadeInMs : 1;
        } else if (elapsed > ov.fadeInMs + ov.holdMs) {
          const outElapsed = elapsed - ov.fadeInMs - ov.holdMs;
          a *= ov.fadeOutMs > 0 ? Math.max(0, 1 - outElapsed / ov.fadeOutMs) : 0;
        }
      }
      sp.alpha = Math.max(0, Math.min(1, a));
      sp.visible = sp.alpha > 0.002;
    }
  };

  const syncWindowMode = (state: IRealLiveStageState) => {
    if (state.windowMode === 'nvl') {
      document.body.classList.add('rl-nvl-mode');
    } else {
      if (typeof document !== 'undefined') {
        document.body.classList.remove('rl-nvl-mode');
      }
    }
  };

  const rebuildWeather = (state: IRealLiveStageState) => {
    const pixiStage = getPixiStage();
    const PIXI = getPIXI();
    if (!pixiStage || !PIXI) return;
    const layer = ensureFxLayer(pixiStage, PIXI);
    if (!layer) return;

    const wantType = state.weather.type || 'none';
    if (wantType === weatherType && (wantType === 'none' || weatherParticles.length > 0)) return;
    weatherType = wantType;

    if (weatherContainer && !weatherContainer.destroyed) {
      weatherContainer.destroy({ children: true });
    }
    weatherContainer = null;
    weatherParticles = [];

    if (wantType === 'none') return;
    const w = pixiStage.stageWidth || 800;
    const h = pixiStage.stageHeight || 600;
    const count = Math.max(12, Math.min(120, Math.round((state.weather.intensity || 1) * 40)));
    weatherContainer = new PIXI.Container();
    weatherContainer.zIndex = 80;
    layer.addChild(weatherContainer);

    for (let i = 0; i < count; i++) {
      const g = new PIXI.Graphics();
      if (wantType === 'snow') {
        const r = 1.5 + Math.random() * 2.5;
        g.beginFill(0xffffff, 0.75 + Math.random() * 0.25);
        g.drawCircle(0, 0, r);
        g.endFill();
      } else if (wantType === 'petals') {
        g.beginFill(0xffd6e4, 0.85);
        g.drawEllipse(0, 0, 4 + Math.random() * 3, 2 + Math.random() * 2);
        g.endFill();
      } else {
        g.beginFill(0xdbeafe, 0.5);
        g.drawRect(0, 0, 1.5, 16 + Math.random() * 14);
        g.endFill();
      }
      const p: IWeatherParticle = {
        x: Math.random() * w,
        y: Math.random() * h,
        vx: wantType === 'rain' ? -1.8 : wantType === 'petals' ? -0.9 + Math.random() * 0.5 : -0.3 + Math.random() * 0.6,
        vy: wantType === 'rain' ? 11 + Math.random() * 5 : wantType === 'petals' ? 1.1 + Math.random() * 1.1 : 0.7 + Math.random() * 1.0,
        phase: Math.random() * Math.PI * 2,
        gfx: g,
      };
      g.position.set(p.x, p.y);
      weatherContainer.addChild(g);
      weatherParticles.push(p);
    }
  };

  const stepFrame = () => {
    const state = getState();
    const now = performance.now();
    syncToneCurves(state);
    syncTint(state);
    syncWindowMode(state);
    rebuildWeather(state);
    syncGans(state, now);
    syncOverlays(state, now);
    syncFlash(state, now);
    syncZoom(state, now);

    const pixiStage = getPixiStage();
    for (const scroll of Object.values(state.scrolls)) {
      const container = findContainer(pixiStage, scroll.target);
      if (!container || container.destroyed) continue;
      const t = scroll.duration > 0 ? Math.min(1, Math.max(0, (now - scroll.startedAt) / scroll.duration)) : 1;
      const k = easeValue(t, scroll.ease);
      container.x = scroll.fromX + (scroll.toX - scroll.fromX) * k;
      container.y = scroll.fromY + (scroll.toY - scroll.fromY) * k;
      if (t >= 1) scroll.done = true;
    }

    if (weatherParticles.length > 0 && pixiStage) {
      const w = pixiStage.stageWidth || 800;
      const h = pixiStage.stageHeight || 600;
      for (const p of weatherParticles) {
        p.phase += 0.03;
        p.x += p.vx + (weatherType === 'rain' ? 0 : Math.sin(p.phase) * 0.4);
        p.y += p.vy;
        if (p.y > h + 20) {
          p.y = -20;
          p.x = Math.random() * w;
        }
        if (p.x < -20) p.x = w + 20;
        if (p.x > w + 20) p.x = -20;
        p.gfx.position.set(p.x, p.y);
        if (weatherType === 'petals') p.gfx.rotation = Math.sin(p.phase) * 0.6;
      }
    }

    rafId = window.requestAnimationFrame(stepFrame);
  };

  const ensureRaf = () => {
    if (rafId === null && typeof window !== 'undefined') {
      rafId = window.requestAnimationFrame(stepFrame);
    }
  };

  return {
    name: 'reallive-stage',
    version: '1.2.0',
    stateSlice: {
      key: SLICE_KEY,
      initialState: () => cloneState(DEFAULT_STATE),
      serialize: serializeState,
      deserialize: (raw) => {
        ensureRaf();
        return cloneState(raw);
      },
    },
    setup(ctx) {
      runtimeCtx = ctx;
      void Promise.all([loadCurves(), loadGanData()]).then(() => syncToneCurves(getState()));
      ensureRaf();
    },
    commands: {
      rlToneCurve: {
        autoNext: true,
        execute(args, ctx) {
          const target = String(args.target ?? 'all');
          const curveId = Math.max(0, Number(args.curveId ?? 0) || 0);
          void loadCurves();
          ctx.setPluginState<IRealLiveStageState>(SLICE_KEY, (prev) => {
            const cur = cloneState(prev);
            if (target === 'all' && curveId === 0) cur.toneCurves = {};
            else if (curveId === 0) delete cur.toneCurves[target];
            else cur.toneCurves[target] = curveId;
            return cur;
          });
          syncToneCurves(getState());
          ensureRaf();
        },
      },
      rlTint: {
        autoNext: true,
        execute(args, ctx) {
          const mode = String(args.mode ?? 'none');
          const color = String(args.color ?? '#000000');
          const alpha = Math.max(0, Math.min(1, Number(args.alpha ?? 0) || 0));
          const duration = Math.max(0, Number(args.duration ?? 0) || 0);
          ctx.setPluginState<IRealLiveStageState>(SLICE_KEY, (prev) => ({
            ...cloneState(prev),
            tint: { mode, color, alpha, duration },
          }));
          syncTint(getState());
          ensureRaf();
        },
      },
      rlWindow: {
        autoNext: true,
        execute(args, ctx) {
          const mode = String(args.mode ?? 'adv') === 'nvl' ? 'nvl' : 'adv';
          ctx.setPluginState<IRealLiveStageState>(SLICE_KEY, (prev) => ({
            ...cloneState(prev),
            windowMode: mode,
          }));
          syncWindowMode(getState());
        },
      },
      rlScroll: {
        autoNext: true,
        execute(args, ctx) {
          const target = String(args.target ?? 'bg-main');
          const fromX = Number(args.fromX ?? 0) || 0;
          const fromY = Number(args.fromY ?? 0) || 0;
          const toX = Number(args.toX ?? 0) || 0;
          const toY = Number(args.toY ?? 0) || 0;
          const duration = Math.max(0, Number(args.duration ?? 0) || 0);
          const ease = String(args.ease ?? 'linear');
          ctx.setPluginState<IRealLiveStageState>(SLICE_KEY, (prev) => {
            const cur = cloneState(prev);
            if (duration <= 0 && fromX === toX && fromY === toY) {
              delete cur.scrolls[target];
            } else {
              cur.scrolls[target] = {
                target,
                fromX,
                fromY,
                toX,
                toY,
                duration,
                ease,
                startedAt: performance.now(),
                done: duration <= 0,
              };
            }
            return cur;
          });
          ensureRaf();
        },
      },
      rlWeather: {
        autoNext: true,
        execute(args, ctx) {
          const type = String(args.type ?? 'none');
          const intensity = Math.max(0, Number(args.intensity ?? 1) || 1);
          ctx.setPluginState<IRealLiveStageState>(SLICE_KEY, (prev) => ({
            ...cloneState(prev),
            weather: { type, intensity },
          }));
          rebuildWeather(getState());
          ensureRaf();
        },
      },
      rlGan: {
        autoNext: true,
        execute(args, ctx) {
          void loadGanData();
          const slot = String(args.slot ?? 'fx0');
          const gan = String(args.gan ?? '').toLowerCase();
          ctx.setPluginState<IRealLiveStageState>(SLICE_KEY, (prev) => {
            const cur = cloneState(prev);
            if (slot === '*') {
              cur.gans = {};
              return cur;
            }
            if (!gan || gan === 'none') {
              delete cur.gans[slot];
              return cur;
            }
            cur.gans[slot] = {
              slot,
              gan,
              animIndex: Math.max(0, Number(args.animIndex ?? 0) || 0),
              x: Number(args.x ?? 0) || 0,
              y: Number(args.y ?? 0) || 0,
              loop: Boolean(args.loop),
              holdEnd: Boolean(args.holdEnd),
              scale: Number(args.scale ?? 1) || 1,
              alpha: args.alpha !== undefined ? Math.max(0, Math.min(1, Number(args.alpha))) : 1,
              blend: String(args.blend ?? 'normal'),
              startedAt: performance.now(),
              done: false,
            };
            return cur;
          });
          ensureRaf();
        },
      },
      rlFlash: {
        autoNext: true,
        execute(args, ctx) {
          const color = String(args.color ?? '#ffffff');
          const inMs = Math.max(0, Number(args.inMs ?? 60) || 0);
          const holdMs = Math.max(0, Number(args.holdMs ?? 60) || 0);
          const outMs = Math.max(0, Number(args.outMs ?? 200) || 0);
          const alpha = args.alpha !== undefined ? Math.max(0, Math.min(1, Number(args.alpha))) : 0.9;
          const count = Math.max(1, Number(args.count ?? 1) || 1);
          ctx.setPluginState<IRealLiveStageState>(SLICE_KEY, (prev) => ({
            ...cloneState(prev),
            flash: { color, inMs, holdMs, outMs, alpha, count, startedAt: performance.now(), done: false },
          }));
          ensureRaf();
        },
      },
      rlZoom: {
        autoNext: true,
        execute(args, ctx) {
          const scale = Math.max(0.2, Number(args.scale ?? 1) || 1);
          const cx = Number(args.cx ?? 400);
          const cy = Number(args.cy ?? 300);
          const duration = Math.max(0, Number(args.duration ?? 0) || 0);
          const returnMs = Math.max(0, Number(args.returnMs ?? 0) || 0);
          ctx.setPluginState<IRealLiveStageState>(SLICE_KEY, (prev) => ({
            ...cloneState(prev),
            zoom:
              Math.abs(scale - 1) < 0.001 && duration <= 0
                ? null
                : { scale, cx, cy, duration, returnMs, startedAt: performance.now(), done: false },
          }));
          ensureRaf();
        },
      },
      rlOverlay: {
        autoNext: true,
        execute(args, ctx) {
          const slot = String(args.slot ?? 'ov0');
          const src = String(args.src ?? '');
          ctx.setPluginState<IRealLiveStageState>(SLICE_KEY, (prev) => {
            const cur = cloneState(prev);
            if (slot === '*') {
              cur.overlays = {};
              return cur;
            }
            if (!src || src === 'none') {
              delete cur.overlays[slot];
              return cur;
            }
            const x = Number(args.x ?? 0) || 0;
            const y = Number(args.y ?? 0) || 0;
            const toX = args.toX !== undefined ? Number(args.toX) : x;
            const toY = args.toY !== undefined ? Number(args.toY) : y;
            const alpha = args.alpha !== undefined ? Math.max(0, Math.min(1, Number(args.alpha))) : 1;
            const toAlpha = args.toAlpha !== undefined ? Math.max(0, Math.min(1, Number(args.toAlpha))) : alpha;
            const scale = args.scale !== undefined ? Number(args.scale) || 1 : 1;
            const toScale = args.toScale !== undefined ? Number(args.toScale) || scale : scale;
            cur.overlays[slot] = {
              slot,
              src,
              x,
              y,
              toX,
              toY,
              alpha,
              toAlpha,
              scale,
              toScale,
              fadeInMs: Math.max(0, Number(args.fadeInMs ?? 0) || 0),
              holdMs: Math.max(0, Number(args.holdMs ?? 0) || 0),
              fadeOutMs: Math.max(0, Number(args.fadeOutMs ?? 0) || 0),
              duration: Math.max(0, Number(args.duration ?? 0) || 0),
              blend: String(args.blend ?? 'normal'),
              clearOnEnd: args.clearOnEnd !== false,
              startedAt: performance.now(),
              done: false,
            };
            return cur;
          });
          ensureRaf();
        },
      },
    },
    dispose() {
      if (rafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      for (const sp of ganSprites.values()) {
        try {
          if (sp && !sp.destroyed) sp.destroy();
        } catch {
          // ignore
        }
      }
      ganSprites.clear();
      for (const e of overlaySprites.values()) {
        try {
          if (e.sprite && !e.sprite.destroyed) e.sprite.destroy();
        } catch {
          // ignore
        }
      }
      overlaySprites.clear();
      if (fxLayer && !fxLayer.destroyed) fxLayer.destroy({ children: true });
      if (svgDefsEl && svgDefsEl.parentNode) svgDefsEl.parentNode.removeChild(svgDefsEl);
      fxLayer = null;
      tintOverlay = null;
      flashOverlay = null;
      weatherContainer = null;
      weatherParticles = [];
      svgDefsEl = null;
      if (typeof document !== 'undefined') {
        document.body.classList.remove('rl-nvl-mode');
      }
      runtimeCtx = null;
    },
  };
};

export { realliveStageManifest } from './manifest';
