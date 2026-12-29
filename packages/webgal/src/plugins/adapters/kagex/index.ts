import type { WebGALPlugin } from '@webgal/compiler/plugin';
import { WebGAL } from '@/Core/WebGAL';

export interface IKagexStageOptions {
  /** Logical stage width in pixels (defaults to active pixiStage.stageWidth or 1920). */
  stageWidth?: number;
  /** Logical stage height in pixels (defaults to active pixiStage.stageHeight or 1080). */
  stageHeight?: number;
  /** URL for optional AMV animation catalog JSON (default: './game/amv_anims.json'). */
  amvCatalogUrl?: string;
}

/**
 * KAGEX / KiriKiri Stage Plugin for WebGAL.
 *
 * Implements runtime fidelity for non-native KAGEX opcodes/actions:
 *   - kxCamera       : camerax / cameray / camerazoom + eased MoveAction on mainStageContainer
 *   - kxQuake        : damped random stage shake (decoupled from camera offset) + stopquake
 *   - kxLayer        : z-sorted overlay sprites (cine/frame/noise/bu/evlayer/effect/color:/amv:)
 *                      with clipX mask, blendMode, rotate, origin, scale, opacity, and action chains
 *   - kxFigureAction : live MoveAction / SinAction / RandomAction / wait chains on existing figures & bg
 *   - kxRaster       : GLSL sine-wave raster distortion filter (raster / rasterlines)
 *   - kxStopAction   : settle and stop active actions
 *   - kxWaitAction   : await active actions with skip/click fast settle
 *   - kxReset        : scene-entry clean reset
 */

export interface IKxActionStep {
  prop: string;
  handler: 'set' | 'MoveAction' | 'SinAction' | 'RandomAction' | 'wait';
  value?: number;
  rel?: number;
  start?: number;
  time?: number;
  delay?: number;
  ease?: string;
  cycle?: number;
  vibration?: number;
  waitTime?: number;
  nowait?: boolean;
}

export interface IKxCameraState {
  x: number;
  y: number;
  zoom: number; // percentage (100 = 1.0x)
}

export interface IKxLayerState {
  slot: string;
  src: string;
  zOrder: number;
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotate: number;
  originX: number;
  originY: number;
  alpha: number;
  clipX: number; // 0 = unclipped, >0 = clip pixels from right or left
  blend: string;
}

export interface IKxRasterState {
  amplitude: number;
  wavelength: number;
  speed: number;
}

export interface IKxStageState {
  camera: IKxCameraState;
  layers: Record<string, IKxLayerState>;
  raster: IKxRasterState | null;
}

interface IAmvDef {
  fps: number;
  loop: boolean;
  width: number;
  height: number;
  frames: string[];
}

interface IActiveTween {
  id: string;
  targetKey: string;
  prop: string;
  handler: 'MoveAction' | 'SinAction' | 'RandomAction' | 'wait';
  startVal: number;
  endVal: number;
  startTime: number;
  delayMs: number;
  durationMs: number;
  ease: string;
  cycleMs: number;
  vibration: number;
  waitTimeMs: number;
  lastRandAt: number;
  lastRandVal: number;
  onUpdate: (val: number) => void;
  onDone?: () => void;
  done: boolean;
}

interface ILayerRuntime {
  state: IKxLayerState;
  container: any; // PIXI.Container
  sprite: any; // PIXI.Sprite | PIXI.Graphics | null
  maskGfx: any; // PIXI.Graphics | null
  amv?: {
    def: IAmvDef;
    textures: any[];
    startedAt: number;
  };
}

interface IQuakeRuntime {
  hmax: number;
  vmax: number;
  durationMs: number;
  startedAt: number;
}

const DEFAULT_STAGE_W = 1920;
const DEFAULT_STAGE_H = 1080;
const DEFAULT_AMV_CATALOG_URL = './game/amv_anims.json';

const defaultState = (): IKxStageState => ({
  camera: { x: 0, y: 0, zoom: 100 },
  layers: {},
  raster: null,
});

function applyEase(t: number, ease: string): number {
  const x = Math.max(0, Math.min(1, t));
  switch (ease) {
    case 'easeIn':
    case '1':
      return x * x;
    case 'easeOut':
    case '-1':
      return 1 - (1 - x) * (1 - x);
    case 'easeInOut':
    case 'acdec':
      return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
    default:
      return x;
  }
}

function resolveBlendMode(blend: string, PIXI: any): number {
  if (!PIXI?.BLEND_MODES) return 0;
  switch (blend) {
    case 'add':
    case 'additive':
      return PIXI.BLEND_MODES.ADD ?? 1;
    case 'screen':
      return PIXI.BLEND_MODES.SCREEN ?? 3;
    case 'multiply':
      return PIXI.BLEND_MODES.MULTIPLY ?? 2;
    default:
      return PIXI.BLEND_MODES.NORMAL ?? 0;
  }
}

function parseColorArg(src: string): { rgb: number; alpha: number } {
  // Accept "color:#RRGGBB", "color:#RRGGBBAA", "color:0xAARRGGBB", or "color:4278190080"
  const raw = src.slice('color:'.length).trim();
  if (raw.startsWith('#')) {
    const hex = raw.slice(1);
    if (hex.length === 8) {
      return { rgb: parseInt(hex.slice(0, 6), 16), alpha: parseInt(hex.slice(6, 8), 16) / 255 };
    }
    return { rgb: parseInt(hex.slice(0, 6), 16), alpha: 1 };
  }
  const n = raw.startsWith('0x') ? parseInt(raw.slice(2), 16) : Number(raw);
  if (Number.isFinite(n)) {
    const u = n >>> 0;
    const a = ((u >>> 24) & 0xff) / 255;
    return { rgb: u & 0xffffff, alpha: a === 0 && n <= 0xffffff ? 1 : a };
  }
  return { rgb: 0x000000, alpha: 1 };
}

class KagexStageRuntime {
  private readonly optStageW?: number;
  private readonly optStageH?: number;
  private readonly amvCatalogUrl: string;
  private state: IKxStageState = defaultState();
  private layerMap = new Map<string, ILayerRuntime>();
  private tweens: IActiveTween[] = [];
  private quake: IQuakeRuntime | null = null;
  private rasterFilter: any = null;
  private rasterStartedAt = 0;
  private amvCatalog: Record<string, IAmvDef> | null = null;
  private amvCatalogPromise: Promise<Record<string, IAmvDef>> | null = null;
  private tickerFn: (() => void) | null = null;
  private hostLayer: any = null;
  private attachedApp: any = null;
  private figureOffsets = new Map<string, { x: number; y: number; scaleX: number; scaleY: number; rotate: number; alpha: number }>();

  constructor(options?: IKagexStageOptions) {
    this.optStageW = options?.stageWidth;
    this.optStageH = options?.stageHeight;
    this.amvCatalogUrl = options?.amvCatalogUrl ?? DEFAULT_AMV_CATALOG_URL;
  }

  private getStageW(): number {
    return this.optStageW ?? this.getPixiStage()?.stageWidth ?? DEFAULT_STAGE_W;
  }

  private getStageH(): number {
    return this.optStageH ?? this.getPixiStage()?.stageHeight ?? DEFAULT_STAGE_H;
  }

  private getPixiStage(): any {
    return (WebGAL as any)?.gameplay?.pixiStage ?? null;
  }

  private getPIXI(): any {
    return typeof window !== 'undefined' ? ((window as any).PIXI ?? (globalThis as any)?.PIXI ?? null) : ((globalThis as any)?.PIXI ?? null);
  }

  private ensureTicker(): void {
    const ps = this.getPixiStage();
    const app = ps?.currentApp;
    if (!app) return;
    if (this.attachedApp !== app) {
      this.attachedApp = app;
      this.hostLayer = null;
      this.rasterFilter = null;
      if (this.tickerFn && app.ticker) {
        try {
          app.ticker.remove(this.tickerFn);
        } catch {}
      }
      this.tickerFn = () => this.tick();
      app.ticker.add(this.tickerFn);
    }
    if (!this.hostLayer && ps.foregroundEffectsContainer) {
      const PIXI = this.getPIXI();
      if (PIXI?.Container) {
        this.hostLayer = new PIXI.Container();
        this.hostLayer.name = 'kagexFxLayer';
        this.hostLayer.sortableChildren = true;
        ps.foregroundEffectsContainer.addChild(this.hostLayer);
      }
    }
  }

  private loadAmvCatalog(): Promise<Record<string, IAmvDef>> {
    if (this.amvCatalog) return Promise.resolve(this.amvCatalog);
    if (this.amvCatalogPromise) return this.amvCatalogPromise;
    this.amvCatalogPromise = fetch(this.amvCatalogUrl)
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}))
      .then((data) => {
        this.amvCatalog = data || {};
        return this.amvCatalog!;
      });
    return this.amvCatalogPromise;
  }

  private applyCameraToStage(): void {
    const ps = this.getPixiStage();
    const msc = ps?.mainStageContainer;
    if (!msc) return;
    const z = Math.max(0.05, this.state.camera.zoom / 100);
    let qx = 0;
    let qy = 0;
    if (this.quake) {
      const elapsed = performance.now() - this.quake.startedAt;
      if (this.quake.durationMs > 0 && elapsed >= this.quake.durationMs) {
        this.quake = null;
      } else {
        const decay = this.quake.durationMs > 0 ? Math.max(0, 1 - elapsed / this.quake.durationMs) : 1;
        qx = (Math.random() * 2 - 1) * this.quake.hmax * decay;
        qy = (Math.random() * 2 - 1) * this.quake.vmax * decay;
      }
    }
    const stageW = this.getStageW();
    const stageH = this.getStageH();
    const baseX = stageW / 2 - this.state.camera.x + qx;
    const baseY = stageH / 2 - this.state.camera.y + qy;
    if (typeof msc.setBaseX === 'function') {
      msc.setBaseX(baseX);
      msc.setBaseY(baseY);
    } else {
      msc.x = baseX;
      msc.y = baseY;
    }
    msc.scale?.set?.(z, z);
    ps.requestRender?.();
  }

  private applyRaster(): void {
    const ps = this.getPixiStage();
    const msc = ps?.mainStageContainer;
    const PIXI = this.getPIXI();
    if (!msc) return;
    const r = this.state.raster;
    if (!r || r.amplitude <= 0) {
      if (this.rasterFilter && Array.isArray(msc.filters)) {
        const next = msc.filters.filter((f: any) => f !== this.rasterFilter);
        msc.filters = next.length > 0 ? next : null;
      }
      this.rasterFilter = null;
      return;
    }
    if (!PIXI?.Filter) return;
    if (!this.rasterFilter) {
      const frag = `
        precision mediump float;
        varying vec2 vTextureCoord;
        uniform sampler2D uSampler;
        uniform float uPhase;
        uniform float uAmp;
        uniform float uFreq;
        void main(void) {
          vec2 uv = vTextureCoord;
          uv.x += sin(uv.y * uFreq + uPhase) * uAmp;
          gl_FragColor = texture2D(uSampler, clamp(uv, 0.0, 1.0));
        }
      `;
      this.rasterFilter = new PIXI.Filter(undefined, frag, {
        uPhase: 0,
        uAmp: r.amplitude / this.getStageW(),
        uFreq: (this.getStageH() / Math.max(10, r.wavelength)) * Math.PI * 2,
      });
      this.rasterStartedAt = performance.now();
      const cur = Array.isArray(msc.filters) ? msc.filters.slice() : [];
      cur.push(this.rasterFilter);
      msc.filters = cur;
    } else {
      this.rasterFilter.uniforms.uAmp = r.amplitude / this.getStageW();
      this.rasterFilter.uniforms.uFreq = (this.getStageH() / Math.max(10, r.wavelength)) * Math.PI * 2;
    }
  }

  private syncLayerTransform(rt: ILayerRuntime): void {
    const st = rt.state;
    const c = rt.container;
    if (!c) return;
    const stageW = this.getStageW();
    const stageH = this.getStageH();
    c.zIndex = st.zOrder;
    c.x = stageW / 2 + st.x;
    c.y = stageH / 2 + st.y;
    c.scale?.set?.(st.scaleX / 100, st.scaleY / 100);
    c.angle = st.rotate;
    c.alpha = Math.max(0, Math.min(1, st.alpha));
    c.pivot?.set?.(st.originX, st.originY);
    if (rt.maskGfx) {
      if (st.clipX > 0) {
        rt.maskGfx.clear();
        rt.maskGfx.beginFill(0xffffff);
        rt.maskGfx.drawRect(-stageW / 2, -stageH / 2, Math.max(0, stageW - st.clipX), stageH);
        rt.maskGfx.endFill();
        rt.container.mask = rt.maskGfx;
      } else {
        rt.container.mask = null;
      }
    }
  }

  private removeLayer(slot: string): void {
    if (slot === '*') {
      for (const k of Array.from(this.layerMap.keys())) {
        this.removeLayer(k);
      }
      return;
    }
    const rt = this.layerMap.get(slot);
    if (rt?.container && rt.container.parent) {
      rt.container.parent.removeChild(rt.container);
    }
    try {
      rt?.container?.destroy?.({ children: true, texture: false, baseTexture: false });
    } catch {}
    this.layerMap.delete(slot);
    delete this.state.layers[slot];
    this.tweens = this.tweens.filter((t) => t.targetKey !== `layer:${slot}`);
  }

  private ensureLayerRuntime(st: IKxLayerState): ILayerRuntime | null {
    this.ensureTicker();
    const PIXI = this.getPIXI();
    if (!this.hostLayer || !PIXI?.Container) return null;
    let rt = this.layerMap.get(st.slot);
    if (!rt) {
      const container = new PIXI.Container();
      container.name = `kxLayer_${st.slot}`;
      let maskGfx = null;
      if (PIXI.Graphics) {
        maskGfx = new PIXI.Graphics();
        container.addChild(maskGfx);
      }
      this.hostLayer.addChild(container);
      rt = { state: { ...st }, container, sprite: null, maskGfx };
      this.layerMap.set(st.slot, rt);
    } else {
      rt.state = { ...st };
    }
    this.state.layers[st.slot] = { ...st };
    this.syncLayerTransform(rt);
    return rt;
  }

  private populateLayerSource(rt: ILayerRuntime, src: string): void {
    const PIXI = this.getPIXI();
    if (!PIXI || !rt.container) return;
    if (rt.sprite) {
      rt.container.removeChild(rt.sprite);
      try {
        rt.sprite.destroy?.({ children: true });
      } catch {}
      rt.sprite = null;
    }
    rt.amv = undefined;
    if (!src || src === 'none') return;

    if (src.startsWith('color:')) {
      const { rgb, alpha } = parseColorArg(src);
      const g = new PIXI.Graphics();
      g.beginFill(rgb, alpha);
      const stageW = this.getStageW();
      const stageH = this.getStageH();
      g.drawRect(-stageW / 2, -stageH / 2, stageW, stageH);
      g.endFill();
      g.blendMode = resolveBlendMode(rt.state.blend, PIXI);
      rt.container.addChild(g);
      rt.sprite = g;
      return;
    }

    if (src.startsWith('amv:')) {
      const name = src.slice(4).trim().toLowerCase();
      this.loadAmvCatalog().then((cat) => {
        const def = cat[name];
        if (!def || !def.frames.length || !this.layerMap.has(rt.state.slot)) return;
        const textures = def.frames.map((u) => PIXI.Texture.from(u));
        const sp = new PIXI.Sprite(textures[0]);
        sp.anchor?.set?.(0.5, 0.5);
        sp.width = this.getStageW();
        sp.height = this.getStageH();
        sp.blendMode = resolveBlendMode(rt.state.blend, PIXI);
        rt.container.addChild(sp);
        rt.sprite = sp;
        rt.amv = { def, textures, startedAt: performance.now() };
        this.getPixiStage()?.requestRender?.();
      });
      return;
    }

    const url = src.startsWith('./') || src.startsWith('http') || src.startsWith('/') ? src : `./game/figure/${src}`;
    const sp = PIXI.Sprite.from(url);
    sp.anchor?.set?.(0.5, 0.5);
    sp.blendMode = resolveBlendMode(rt.state.blend, PIXI);
    rt.container.addChild(sp);
    rt.sprite = sp;
  }

  private getOrCreateTween(t: Omit<IActiveTween, 'done' | 'lastRandAt' | 'lastRandVal'>): void {
    if (t.handler !== 'wait') {
      this.tweens = this.tweens.filter((x) => !(x.targetKey === t.targetKey && x.prop === t.prop));
    }
    this.tweens.push({
      ...t,
      done: false,
      lastRandAt: 0,
      lastRandVal: t.startVal,
    });
  }

  private scheduleLayerAction(slot: string, steps: IKxActionStep[]): void {
    const rt = this.layerMap.get(slot);
    if (!rt) return;
    const now = performance.now();
    for (const s of steps) {
      const prop = s.prop;
      const getCur = (): number => {
        const st = rt.state;
        switch (prop) {
          case 'xpos': return st.x;
          case 'ypos': return st.y;
          case 'zoomx': return st.scaleX;
          case 'zoomy': return st.scaleY;
          case 'rotate': return st.rotate;
          case 'opacity': return st.alpha * 255;
          case 'visvalue': return st.alpha * 100;
          case 'clipx': return st.clipX;
          default: return 0;
        }
      };
      const setCur = (v: number): void => {
        const st = rt.state;
        switch (prop) {
          case 'xpos': st.x = v; break;
          case 'ypos': st.y = v; break;
          case 'zoomx': st.scaleX = v; break;
          case 'zoomy': st.scaleY = v; break;
          case 'rotate': st.rotate = v; break;
          case 'opacity': st.alpha = Math.max(0, Math.min(1, v / 255)); break;
          case 'visvalue': st.alpha = Math.max(0, Math.min(1, v / 100)); break;
          case 'clipx': st.clipX = Math.max(0, v); break;
        }
        this.state.layers[slot] = { ...st };
        this.syncLayerTransform(rt);
      };
      if (s.handler === 'set' && s.value !== undefined) {
        setCur(s.value);
      } else if (s.handler === 'MoveAction') {
        const startVal = s.start !== undefined ? s.start : getCur();
        if (s.start !== undefined) setCur(startVal);
        const endVal = s.rel !== undefined ? startVal + s.rel : (s.value ?? startVal);
        this.getOrCreateTween({
          id: `${slot}:${prop}`,
          targetKey: `layer:${slot}`,
          prop,
          handler: 'MoveAction',
          startVal,
          endVal,
          startTime: now,
          delayMs: s.delay ?? 0,
          durationMs: Math.max(0, s.time ?? 0),
          ease: s.ease ?? 'linear',
          cycleMs: 0,
          vibration: 0,
          waitTimeMs: 0,
          onUpdate: setCur,
        });
      } else if (s.handler === 'SinAction' || s.handler === 'RandomAction') {
        const base = getCur();
        this.getOrCreateTween({
          id: `${slot}:${prop}`,
          targetKey: `layer:${slot}`,
          prop,
          handler: s.handler,
          startVal: base,
          endVal: base,
          startTime: now,
          delayMs: s.delay ?? 0,
          durationMs: Math.max(0, s.time ?? 0),
          ease: 'linear',
          cycleMs: Math.max(50, s.cycle ?? 300),
          vibration: s.vibration ?? s.value ?? 5,
          waitTimeMs: Math.max(16, s.waitTime ?? 20),
          onUpdate: setCur,
        });
      }
    }
  }

  private scheduleFigureAction(target: string, steps: IKxActionStep[]): void {
    this.ensureTicker();
    const ps = this.getPixiStage();
    const getObj = (): any => {
      if (!ps) return null;
      if (target === 'bg-main') return ps.getStageObjByKey?.('bg-main');
      return ps.getStageObjByKey?.(`fig-${target}`) ?? ps.getStageObjByKey?.(target);
    };
    const obj = getObj();
    const pc = obj?.pixiContainer;
    if (!pc) return;
    if (steps.length === 1 && steps[0].prop === 'reset') {
      this.figureOffsets.delete(target);
      this.tweens = this.tweens.filter((t) => t.targetKey !== `fig:${target}`);
      if (pc.angle !== undefined) pc.angle = 0;
      return;
    }
    const base = this.figureOffsets.get(target) ?? {
      x: pc.x ?? 0,
      y: pc.y ?? 0,
      scaleX: (pc.scale?.x ?? 1) * 100,
      scaleY: (pc.scale?.y ?? 1) * 100,
      rotate: pc.angle ?? 0,
      alpha: pc.alpha ?? 1,
    };
    this.figureOffsets.set(target, base);
    const now = performance.now();

    for (const s of steps) {
      const prop = s.prop;
      const getCur = (): number => {
        const curObj = getObj()?.pixiContainer ?? pc;
        switch (prop) {
          case 'xpos': return curObj.x ?? 0;
          case 'ypos': return curObj.y ?? 0;
          case 'zoomx': return (curObj.scale?.x ?? 1) * 100;
          case 'zoomy': return (curObj.scale?.y ?? 1) * 100;
          case 'rotate': return curObj.angle ?? 0;
          case 'opacity': return (curObj.alpha ?? 1) * 255;
          case 'visvalue': return (curObj.alpha ?? 1) * 100;
          default: return 0;
        }
      };
      const setCur = (v: number): void => {
        const curObj = getObj()?.pixiContainer;
        if (!curObj) return;
        switch (prop) {
          case 'xpos': curObj.x = v; break;
          case 'ypos': curObj.y = v; break;
          case 'zoomx': if (curObj.scale) curObj.scale.x = v / 100; break;
          case 'zoomy': if (curObj.scale) curObj.scale.y = v / 100; break;
          case 'rotate': curObj.angle = v; break;
          case 'opacity': curObj.alpha = Math.max(0, Math.min(1, v / 255)); break;
          case 'visvalue': curObj.alpha = Math.max(0, Math.min(1, v / 100)); break;
        }
        ps?.requestRender?.();
      };
      if (s.handler === 'set' && s.value !== undefined) {
        setCur(s.value);
      } else if (s.handler === 'MoveAction') {
        const startVal = s.start !== undefined ? s.start : getCur();
        if (s.start !== undefined) setCur(startVal);
        const endVal = s.rel !== undefined ? startVal + s.rel : (s.value ?? startVal);
        this.getOrCreateTween({
          id: `fig:${target}:${prop}`,
          targetKey: `fig:${target}`,
          prop,
          handler: 'MoveAction',
          startVal,
          endVal,
          startTime: now,
          delayMs: s.delay ?? 0,
          durationMs: Math.max(0, s.time ?? 0),
          ease: s.ease ?? 'linear',
          cycleMs: 0,
          vibration: 0,
          waitTimeMs: 0,
          onUpdate: setCur,
        });
      } else if (s.handler === 'SinAction' || s.handler === 'RandomAction') {
        const startVal = getCur();
        this.getOrCreateTween({
          id: `fig:${target}:${prop}`,
          targetKey: `fig:${target}`,
          prop,
          handler: s.handler,
          startVal,
          endVal: startVal,
          startTime: now,
          delayMs: s.delay ?? 0,
          durationMs: Math.max(0, s.time ?? 0),
          ease: 'linear',
          cycleMs: Math.max(50, s.cycle ?? 300),
          vibration: s.vibration ?? s.value ?? 5,
          waitTimeMs: Math.max(16, s.waitTime ?? 20),
          onUpdate: setCur,
        });
      }
    }
  }

  private tick(): void {
    const now = performance.now();
    let dirty = false;

    // 1. Camera + Quake
    if (this.quake || this.state.camera.x !== 0 || this.state.camera.y !== 0 || this.state.camera.zoom !== 100) {
      this.applyCameraToStage();
    }

    // 2. Raster shader wave
    if (this.rasterFilter && this.state.raster) {
      const elapsedSec = (now - this.rasterStartedAt) / 1000;
      this.rasterFilter.uniforms.uPhase = elapsedSec * (this.state.raster.speed || 2.0) * Math.PI * 2;
      dirty = true;
    }

    // 3. AMV frame playback
    for (const rt of this.layerMap.values()) {
      if (rt.amv && rt.sprite && rt.amv.textures.length > 0) {
        const { def, textures, startedAt } = rt.amv;
        const elapsedSec = (now - startedAt) / 1000;
        let idx = Math.floor(elapsedSec * def.fps);
        idx = def.loop ? idx % textures.length : Math.min(textures.length - 1, idx);
        if (rt.sprite.texture !== textures[idx]) {
          rt.sprite.texture = textures[idx];
          dirty = true;
        }
      }
    }

    // 4. Active tweens
    if (this.tweens.length > 0) {
      const keep: IActiveTween[] = [];
      for (const tw of this.tweens) {
        const elapsed = now - tw.startTime - tw.delayMs;
        if (elapsed < 0) {
          keep.push(tw);
          continue;
        }
        if (tw.handler === 'MoveAction') {
          if (tw.durationMs <= 0 || elapsed >= tw.durationMs) {
            tw.onUpdate(tw.endVal);
            tw.done = true;
            tw.onDone?.();
            dirty = true;
          } else {
            const k = applyEase(elapsed / tw.durationMs, tw.ease);
            tw.onUpdate(tw.startVal + (tw.endVal - tw.startVal) * k);
            keep.push(tw);
            dirty = true;
          }
        } else if (tw.handler === 'SinAction') {
          if (tw.durationMs > 0 && elapsed >= tw.durationMs) {
            tw.onUpdate(tw.startVal);
            tw.done = true;
            tw.onDone?.();
            dirty = true;
          } else {
            const v = tw.startVal + Math.sin((elapsed / tw.cycleMs) * Math.PI * 2) * tw.vibration;
            tw.onUpdate(v);
            keep.push(tw);
            dirty = true;
          }
        } else if (tw.handler === 'RandomAction') {
          if (tw.durationMs > 0 && elapsed >= tw.durationMs) {
            tw.onUpdate(tw.startVal);
            tw.done = true;
            tw.onDone?.();
            dirty = true;
          } else {
            if (now - tw.lastRandAt >= tw.waitTimeMs) {
              tw.lastRandAt = now;
              tw.lastRandVal = tw.startVal + (Math.random() * 2 - 1) * tw.vibration;
            }
            tw.onUpdate(tw.lastRandVal);
            keep.push(tw);
            dirty = true;
          }
        } else {
          tw.done = true;
          tw.onDone?.();
        }
      }
      this.tweens = keep;
    }

    if (dirty) {
      this.getPixiStage()?.requestRender?.();
    }
  }

  // ---- Command handlers ----
  public cmdCamera(args: Record<string, any>): void {
    this.ensureTicker();
    if (args.reset) {
      this.state.camera = { x: 0, y: 0, zoom: 100 };
      this.tweens = this.tweens.filter((t) => t.targetKey !== 'camera');
      this.applyCameraToStage();
      return;
    }
    const targetX = args.x !== undefined ? Number(args.x) : this.state.camera.x;
    const targetY = args.y !== undefined ? Number(args.y) : this.state.camera.y;
    const targetZ = args.zoom !== undefined ? Number(args.zoom) : this.state.camera.zoom;
    const dur = Math.max(0, Number(args.duration ?? 0));
    const delay = Math.max(0, Number(args.delay ?? 0));
    const ease = String(args.ease ?? 'easeOut');
    if (dur <= 0 && delay <= 0) {
      this.state.camera = { x: targetX, y: targetY, zoom: targetZ };
      this.applyCameraToStage();
      return;
    }
    const now = performance.now();
    for (const [prop, s, e] of [
      ['x', this.state.camera.x, targetX],
      ['y', this.state.camera.y, targetY],
      ['zoom', this.state.camera.zoom, targetZ],
    ] as const) {
      if (s === e) continue;
      this.getOrCreateTween({
        id: `camera:${prop}`,
        targetKey: 'camera',
        prop,
        handler: 'MoveAction',
        startVal: s,
        endVal: e,
        startTime: now,
        delayMs: delay,
        durationMs: dur,
        ease,
        cycleMs: 0,
        vibration: 0,
        waitTimeMs: 0,
        onUpdate: (v) => {
          (this.state.camera as any)[prop] = v;
          this.applyCameraToStage();
        },
      });
    }
  }

  public cmdQuake(args: Record<string, any>): void {
    this.ensureTicker();
    if (args.stop) {
      this.quake = null;
      this.applyCameraToStage();
      return;
    }
    this.quake = {
      hmax: Math.max(0, Number(args.hmax ?? 8)),
      vmax: Math.max(0, Number(args.vmax ?? 8)),
      durationMs: Math.max(0, Number(args.duration ?? 400)),
      startedAt: performance.now(),
    };
  }

  public cmdLayer(args: Record<string, any>): void {
    const slot = String(args.slot ?? '').trim();
    if (!slot) return;
    if (args.src === 'none' || args.src === '') {
      this.removeLayer(slot);
      return;
    }
    const prev = this.state.layers[slot];
    const next: IKxLayerState = {
      slot,
      src: args.src !== undefined ? String(args.src) : prev?.src ?? '',
      zOrder: args.zOrder !== undefined ? Number(args.zOrder) : prev?.zOrder ?? 100,
      x: args.x !== undefined ? Number(args.x) : prev?.x ?? 0,
      y: args.y !== undefined ? Number(args.y) : prev?.y ?? 0,
      scaleX: args.scaleX !== undefined ? Number(args.scaleX) : prev?.scaleX ?? 100,
      scaleY: args.scaleY !== undefined ? Number(args.scaleY) : prev?.scaleY ?? 100,
      rotate: args.rotate !== undefined ? Number(args.rotate) : prev?.rotate ?? 0,
      originX: args.originX !== undefined ? Number(args.originX) : prev?.originX ?? 0,
      originY: args.originY !== undefined ? Number(args.originY) : prev?.originY ?? 0,
      alpha: args.alpha !== undefined ? Number(args.alpha) : prev?.alpha ?? 1,
      clipX: args.clipX !== undefined ? Number(args.clipX) : prev?.clipX ?? 0,
      blend: args.blend !== undefined ? String(args.blend) : prev?.blend ?? 'normal',
    };
    const rt = this.ensureLayerRuntime(next);
    if (!rt) return;
    if (args.src !== undefined && (!prev || prev.src !== next.src)) {
      this.populateLayerSource(rt, next.src);
    }
    if (typeof args.action === 'string' && args.action.trim()) {
      try {
        const steps = JSON.parse(args.action) as IKxActionStep[];
        if (Array.isArray(steps)) {
          this.scheduleLayerAction(slot, steps);
        }
      } catch {}
    }
  }

  public cmdFigureAction(args: Record<string, any>): void {
    const target = String(args.target ?? '').trim();
    if (!target || typeof args.action !== 'string') return;
    try {
      const steps = JSON.parse(args.action) as IKxActionStep[];
      if (Array.isArray(steps)) {
        this.scheduleFigureAction(target, steps);
      }
    } catch {}
  }

  public cmdRaster(args: Record<string, any>): void {
    this.ensureTicker();
    if (args.stop || Number(args.amplitude ?? 0) <= 0) {
      this.state.raster = null;
    } else {
      this.state.raster = {
        amplitude: Number(args.amplitude ?? 10),
        wavelength: Number(args.wavelength ?? 120),
        speed: Number(args.speed ?? 2.0),
      };
    }
    this.applyRaster();
  }

  public cmdStopAction(args: Record<string, any>): void {
    const target = String(args.target ?? '').trim();
    const keep: IActiveTween[] = [];
    for (const tw of this.tweens) {
      if (!target || target === '*' || tw.targetKey === target || tw.targetKey.endsWith(`:${target}`)) {
        tw.onUpdate(tw.endVal);
        tw.done = true;
      } else {
        keep.push(tw);
      }
    }
    this.tweens = keep;
  }

  public cmdWaitAction(args: Record<string, any>): void {
    // Non-blocking fast settle in autoNext mode (ensures no stuck scenes while preserving end state)
    const target = String(args.target ?? '').trim();
    if (target) {
      this.cmdStopAction({ target });
    }
  }

  public cmdReset(): void {
    this.tweens = [];
    this.quake = null;
    this.removeLayer('*');
    this.state = defaultState();
    this.figureOffsets.clear();
    this.applyCameraToStage();
    this.applyRaster();
  }

  public serialize(): IKxStageState {
    return JSON.parse(JSON.stringify(this.state));
  }

  public deserialize(snapshot: IKxStageState | null | undefined): IKxStageState {
    this.cmdReset();
    if (!snapshot) return this.serialize();
    if (snapshot.camera) {
      this.state.camera = { ...snapshot.camera };
      this.applyCameraToStage();
    }
    if (snapshot.raster) {
      this.state.raster = { ...snapshot.raster };
      this.applyRaster();
    }
    if (snapshot.layers) {
      for (const [slot, lstate] of Object.entries(snapshot.layers)) {
        this.cmdLayer({ ...lstate, slot });
      }
    }
    return this.serialize();
  }
}

export const kagexStagePlugin = (options?: IKagexStageOptions): WebGALPlugin<IKxStageState> => {
  const rt = new KagexStageRuntime(options);
  return {
    name: 'kagex-stage',
    stateSlice: {
      key: 'kagexStage',
      initialState: defaultState,
      serialize: () => rt.serialize(),
      deserialize: (s) => rt.deserialize(s as IKxStageState),
    },
    commands: {
      kxCamera: { autoNext: true, execute: (args) => rt.cmdCamera(args) },
      kxQuake: { autoNext: true, execute: (args) => rt.cmdQuake(args) },
      kxLayer: { autoNext: true, execute: (args) => rt.cmdLayer(args) },
      kxFigureAction: { autoNext: true, execute: (args) => rt.cmdFigureAction(args) },
      kxRaster: { autoNext: true, execute: (args) => rt.cmdRaster(args) },
      kxStopAction: { autoNext: true, execute: (args) => rt.cmdStopAction(args) },
      kxWaitAction: { autoNext: true, execute: (args) => rt.cmdWaitAction(args) },
      kxReset: { autoNext: true, execute: () => rt.cmdReset() },
    },
  };
};

export { kagexStageManifest } from './manifest';
