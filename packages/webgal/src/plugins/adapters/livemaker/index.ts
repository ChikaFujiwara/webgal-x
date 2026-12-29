import type { ICommandExecContext, WebGALPlugin } from '@webgal/compiler/plugin';
import { WebGAL } from '@/Core/WebGAL';

export interface ILiveMakerStageOptions {
  /** Logical stage width in pixels (default: 960). */
  stageWidth?: number;
  /** Logical stage height in pixels (default: 540). */
  stageHeight?: number;
  /** URL for optional LiveMaker LCM animation catalog JSON (default: './game/lcm_anims.json'). */
  lcmAnimsUrl?: string;
  /** Optional URL for glossary JSON containing `{ glossary: Record<string, entry> }`. Disabled by default. */
  glossaryUrl?: string;
}

const DEFAULT_STAGE_W = 960;
const DEFAULT_STAGE_H = 540;
const SLICE_KEY = 'lmStage';

interface ILcmLayerDef {
  type: 'img' | 'rect' | 'text' | 'snd';
  parent: number;
  start: number;
  dur: number;
  z: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  w1?: number;
  h1?: number;
  w2?: number;
  h2?: number;
  sx1?: number;
  sy1?: number;
  sx2?: number;
  sy2?: number;
  ang1?: number;
  ang2?: number;
  a1?: number;
  a2?: number;
  src?: string;
  nw?: number;
  nh?: number;
  color?: string;
  text?: string;
  font?: string;
  fontSize?: number;
}

interface ILcmAnimDef {
  id: string;
  w: number;
  h: number;
  bg?: string | null;
  fps: number;
  totalFrames: number;
  layers: ILcmLayerDef[];
}

export interface ILmLayerState {
  slot: string;
  kind: 'img' | 'box' | 'caption' | 'lcm';
  src?: string;
  lcmId?: string;
  color?: string;
  text?: string;
  fontSize?: number;
  align?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  scaleX: number;
  scaleY: number;
  angle: number;
  alpha: number;
  visible: boolean;
  priority: number;
  loop?: boolean;
  isBg?: boolean;
  alignX?: string;
  alignY?: string;
  startedAt?: number;
}

export interface ILmMovieState {
  slot: string;
  src: string;
  loop: boolean;
  zoom: number;
  alignX: string;
  alignY: string;
  priority: number;
  alpha: number;
  blend?: string;
}

export interface ILmStageState {
  layers: Record<string, ILmLayerState>;
  movies: Record<string, ILmMovieState>;
  textboxMode: string;
  textboxVisible: boolean;
}

interface IActiveTween {
  slot: string;
  prop: 'x' | 'y' | 'scaleX' | 'scaleY' | 'alpha' | 'angle' | 'w' | 'h';
  from: number;
  to: number;
  startMs: number;
  durationMs: number;
  ease: string;
}

interface IGlossaryEntry {
  id: string;
  termJp?: string;
  term: string;
  reading?: string;
  desc: string;
}

function defaultState(): ILmStageState {
  return {
    layers: {},
    movies: {},
    textboxMode: 'lm-standard',
    textboxVisible: true,
  };
}

function easeProgress(t: number, ease: string): number {
  const x = Math.max(0, Math.min(1, t));
  if (ease === 'INC' || ease === 'easeIn') return x * x;
  if (ease === 'DEC' || ease === 'easeOut') return 1 - (1 - x) * (1 - x);
  return x;
}

function computeAlignedPos(
  alignX: string | undefined,
  alignY: string | undefined,
  w: number,
  h: number,
  offX: number,
  offY: number,
  stageW = DEFAULT_STAGE_W,
  stageH = DEFAULT_STAGE_H,
): { x: number; y: number } {
  let x = offX;
  let y = offY;
  const ax = (alignX || 'L').toUpperCase();
  const ay = (alignY || 'T').toUpperCase();
  if (ax === 'C') x = (stageW - w) / 2 + offX;
  else if (ax === 'R') x = stageW - w + offX;
  if (ay === 'C') y = (stageH - h) / 2 + offY;
  else if (ay === 'B') y = stageH - h + offY;
  return { x, y };
}

// LiveMaker object property IDs (GetProp / SetProp / PropMotion)
function applyPropValue(ly: ILmLayerState, propId: number, rawVal: unknown): void {
  const num = Number(rawVal);
  switch (propId) {
    case 3: // PR_LEFT
      if (Number.isFinite(num)) ly.x = num;
      break;
    case 4: // PR_TOP
      if (Number.isFinite(num)) ly.y = num;
      break;
    case 5: // PR_WIDTH
      if (Number.isFinite(num)) ly.w = Math.max(0, num);
      break;
    case 6: // PR_HEIGHT
      if (Number.isFinite(num)) ly.h = Math.max(0, num);
      break;
    case 11: // PR_ALPHA (0..255)
      if (Number.isFinite(num)) ly.alpha = Math.max(0, Math.min(1, num > 1 ? num / 255 : num));
      break;
    case 12: // PR_PRIORITY
      if (Number.isFinite(num)) ly.priority = num;
      break;
    case 13: // PR_ZOOMX (percentage, 100 = 1.0)
      if (Number.isFinite(num)) ly.scaleX = num / 100;
      break;
    case 14: // PR_ZOOMY
      if (Number.isFinite(num)) ly.scaleY = num / 100;
      break;
    case 15: // PR_ANGLE
      if (Number.isFinite(num)) ly.angle = num;
      break;
    case 47: // PR_VISIBLE
      ly.visible = Boolean(num !== 0 && rawVal !== false && rawVal !== 'false' && rawVal !== '0');
      break;
    default:
      break;
  }
}

function propIdToField(propId: number): IActiveTween['prop'] | null {
  switch (propId) {
    case 3:
      return 'x';
    case 4:
      return 'y';
    case 5:
      return 'w';
    case 6:
      return 'h';
    case 11:
      return 'alpha';
    case 13:
      return 'scaleX';
    case 14:
      return 'scaleY';
    case 15:
      return 'angle';
    default:
      return null;
  }
}

class LmStageRenderer {
  private readonly stageW: number;
  private readonly stageH: number;
  private readonly lcmAnimsUrl: string;
  private readonly glossaryUrl?: string;
  private rootEl: HTMLDivElement | null = null;
  private movieRootEl: HTMLDivElement | null = null;
  private flashEl: HTMLDivElement | null = null;
  private glossaryEl: HTMLDivElement | null = null;
  private inputEl: HTMLDivElement | null = null;
  private nodeMap = new Map<string, HTMLElement>();
  private movieMap = new Map<string, HTMLVideoElement>();
  private lcmDefs: Record<string, ILcmAnimDef> = {};
  private lcmLoaded = false;
  private glossaryMap: Record<string, IGlossaryEntry> = {};
  private glossaryLoaded = false;
  private tweens: IActiveTween[] = [];
  private rafId: number | null = null;
  private quakeTimer: number | null = null;
  private state: ILmStageState = defaultState();
  private onLinkHandler: ((ev: Event) => void) | null = null;
  private onKeyHandler: ((ev: KeyboardEvent) => void) | null = null;

  constructor(options?: ILiveMakerStageOptions) {
    this.stageW = options?.stageWidth ?? DEFAULT_STAGE_W;
    this.stageH = options?.stageHeight ?? DEFAULT_STAGE_H;
    this.lcmAnimsUrl = options?.lcmAnimsUrl ?? './game/lcm_anims.json';
    this.glossaryUrl = options?.glossaryUrl;
  }

  public mount(): void {
    if (this.rootEl) return;
    // Create a responsive 960x540 logical overlay inside the main stage viewport
    const host = this.findStageHost();
    const wrap = document.createElement('div');
    wrap.id = 'lmStageRoot';
    wrap.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:6;overflow:hidden;';

    const inner = document.createElement('div');
    inner.id = 'lmStageCanvas';
    inner.style.cssText =
      'position:relative;width:100%;height:100%;pointer-events:none;overflow:hidden;';
    wrap.appendChild(inner);

    const movieLayer = document.createElement('div');
    movieLayer.id = 'lmMovieLayer';
    movieLayer.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:50;';
    inner.appendChild(movieLayer);

    const flash = document.createElement('div');
    flash.id = 'lmFlipOverlay';
    flash.style.cssText =
      'position:fixed;inset:0;background:#000;opacity:0;pointer-events:none;z-index:35;transition:opacity 180ms ease;';

    host.appendChild(wrap);
    document.body.appendChild(flash);

    this.rootEl = inner;
    this.movieRootEl = movieLayer;
    this.flashEl = flash;

    // Bind inline glossary link handler
    this.onLinkHandler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ link?: string }>).detail;
      const link = String(detail?.link || '');
      if (link.toLowerCase().startsWith('glossary:')) {
        const id = link.slice('glossary:'.length).trim();
        void this.showGlossaryPopup(id);
      }
    };
    window.addEventListener('webgal:inline-link', this.onLinkHandler);

    this.onKeyHandler = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && this.glossaryEl) {
        ev.preventDefault();
        ev.stopPropagation();
        ev.stopImmediatePropagation();
        if ((WebGAL as any)?.gameplay) {
          (WebGAL as any).gameplay.suppressPanicUntil = Date.now() + 500;
        }
        this.closeGlossaryPopup();
      }
    };
    window.addEventListener('keydown', this.onKeyHandler, true);

    // Keep lm-standard textbox mode applied on any newly rendered WebGAL textbox container
    // AND re-parent #lmStageRoot into #pixiContianer once mounted so figures stay behind UI
    const applyModeNow = () => {
      const pixiHost = document.getElementById('pixiContianer');
      if (pixiHost && this.rootEl?.parentElement && this.rootEl.parentElement.parentElement !== pixiHost) {
        pixiHost.appendChild(this.rootEl.parentElement);
      }
      document.querySelectorAll('[data-wg-textbox-mode]').forEach((n) => {
        const cur = (n as HTMLElement).getAttribute('data-wg-textbox-mode');
        if (cur !== this.state.textboxMode) {
          (n as HTMLElement).setAttribute('data-wg-textbox-mode', this.state.textboxMode);
        }
      });
    };
    const mo = new MutationObserver(applyModeNow);
    mo.observe(document.body, { childList: true, subtree: true });
    (this as any)._modeObserver = mo;
    applyModeNow();

    void this.ensureLcmLoaded();
    void this.ensureGlossaryLoaded();
    this.startLoop();
  }

  public dispose(): void {
    const mo = (this as any)._modeObserver as MutationObserver | undefined;
    mo?.disconnect();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.stopQuake(0);
    this.closeGlossaryPopup();
    this.closeInputPopup();
    if (this.onLinkHandler && typeof window !== 'undefined') {
      window.removeEventListener('webgal:inline-link', this.onLinkHandler);
      this.onLinkHandler = null;
    }
    if (this.onKeyHandler && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyHandler, true);
      this.onKeyHandler = null;
    }
    this.rootEl?.parentElement?.remove();
    this.flashEl?.remove();
    this.rootEl = null;
    this.movieRootEl = null;
    this.flashEl = null;
    this.nodeMap.clear();
    this.movieMap.clear();
    this.tweens = [];
  }

  private findStageHost(): HTMLElement {
    return document.getElementById('pixiContianer') || document.getElementById('root') || document.body;
  }

  private async ensureLcmLoaded(): Promise<void> {
    if (this.lcmLoaded) return;
    this.lcmLoaded = true;
    try {
      const res = await fetch(this.lcmAnimsUrl);
      if (res.ok) {
        this.lcmDefs = (await res.json()) as Record<string, ILcmAnimDef>;
      }
    } catch {
      // Optional asset
    }
  }

  private async ensureGlossaryLoaded(): Promise<void> {
    if (this.glossaryLoaded) return;
    this.glossaryLoaded = true;
    if (!this.glossaryUrl) return;
    try {
      const res = await fetch(this.glossaryUrl);
      if (res.ok) {
        const db = (await res.json()) as { glossary?: Record<string, IGlossaryEntry> };
        this.glossaryMap = db.glossary || {};
      }
    } catch {
      // Optional asset
    }
  }

  public getState(): ILmStageState {
    return this.state;
  }

  public setState(next: ILmStageState): void {
    this.state = {
      layers: { ...(next.layers || {}) },
      movies: { ...(next.movies || {}) },
      textboxMode: next.textboxMode || 'lm-standard',
      textboxVisible: next.textboxVisible !== false,
    };
    this.applyTextboxMode(this.state.textboxMode, this.state.textboxVisible, 0);
    this.rebuildDom();
  }

  public reset(): void {
    this.tweens = [];
    this.stopQuake(0);
    this.state = defaultState();
    this.closeGlossaryPopup();
    this.rebuildDom();
  }

  public applyTextboxMode(mode: string, visible: boolean, _dur: number): void {
    this.state.textboxMode = mode || 'lm-standard';
    this.state.textboxVisible = visible;
    try {
      const nodes = document.querySelectorAll('[data-wg-textbox-mode]');
      nodes.forEach((n) => {
        (n as HTMLElement).setAttribute('data-wg-textbox-mode', this.state.textboxMode);
      });
      document.body.dataset.lmTextboxMode = this.state.textboxMode;
      // Also push into WebGAL stage GameVar so React re-renders preserve the mode
      const ss = (WebGAL as any)?.stage?.state;
      if (ss?.GameVar) {
        ss.GameVar._wg_textbox_mode = this.state.textboxMode;
      }
    } catch {
      // Ignore DOM sync errors during early init
    }
  }

  public upsertLayer(ly: ILmLayerState, durationMs = 0): void {
    this.state.layers[ly.slot] = ly;
    this.ensureNode(ly, durationMs);
  }

  public deleteLayer(slot: string, durationMs = 0): void {
    delete this.state.layers[slot];
    this.tweens = this.tweens.filter((t) => t.slot !== slot);
    const el = this.nodeMap.get(slot);
    if (!el) return;
    this.nodeMap.delete(slot);
    if (durationMs > 0) {
      el.style.transition = `opacity ${durationMs}ms ease`;
      el.style.opacity = '0';
      window.setTimeout(() => el.remove(), durationMs + 40);
    } else {
      el.remove();
    }
  }

  public setProp(target: string, propId: number, value: unknown): void {
    const ly = this.state.layers[target];
    if (!ly) return;
    applyPropValue(ly, propId, value);
    this.syncNodeStyle(ly);
  }

  public startMotion(target: string, propId: number, value: number, durationMs: number, ease: string): void {
    const ly = this.state.layers[target];
    if (!ly) return;
    const field = propIdToField(propId);
    if (!field) return;
    const endVal =
      field === 'alpha' ? Math.max(0, Math.min(1, value > 1 ? value / 255 : value)) : field === 'scaleX' || field === 'scaleY' ? value / 100 : value;
    if (durationMs <= 0) {
      (ly as any)[field] = endVal;
      this.syncNodeStyle(ly);
      return;
    }
    const fromVal = Number((ly as any)[field] ?? 0);
    this.tweens = this.tweens.filter((t) => !(t.slot === target && t.prop === field));
    this.tweens.push({
      slot: target,
      prop: field,
      from: fromVal,
      to: endVal,
      startMs: performance.now(),
      durationMs,
      ease: ease || 'NORMAL',
    });
  }

  public addMovie(mv: ILmMovieState): void {
    this.state.movies[mv.slot] = mv;
    this.mountMovie(mv);
  }

  public stopMovie(slot?: string): void {
    if (!slot || slot === '*') {
      this.state.movies = {};
      for (const v of this.movieMap.values()) {
        v.pause();
        v.remove();
      }
      this.movieMap.clear();
      return;
    }
    delete this.state.movies[slot];
    const v = this.movieMap.get(slot);
    if (v) {
      v.pause();
      v.remove();
      this.movieMap.delete(slot);
    }
  }

  public triggerQuake(targets: string, qx: number, qy: number, durationMs: number, periodMs: number): void {
    this.stopQuake(0);
    const start = performance.now();
    const total = Math.max(100, durationMs);
    const period = Math.max(16, periodMs);
    const applyOffset = (dx: number, dy: number) => {
      const tb = document.getElementById('textBoxMain');
      if (targets.includes('メッセージボックス') && tb) {
        tb.style.transform = `translate(${dx}px, ${dy}px)`;
      } else if (this.rootEl) {
        this.rootEl.style.transform = `translate(${dx}px, ${dy}px)`;
        const pixiCanvas = document.getElementById('pixiCanvas');
        if (pixiCanvas) pixiCanvas.style.transform = `translate(${dx}px, ${dy}px)`;
      }
    };
    this.quakeTimer = window.setInterval(() => {
      const elapsed = performance.now() - start;
      if (elapsed >= total) {
        this.stopQuake(0);
        return;
      }
      const decay = 1 - elapsed / total;
      const dx = (Math.random() * 2 - 1) * qx * decay;
      const dy = (Math.random() * 2 - 1) * qy * decay;
      applyOffset(dx, dy);
    }, period);
  }

  public stopQuake(_dur: number): void {
    if (this.quakeTimer !== null) {
      if (typeof window !== 'undefined') window.clearInterval(this.quakeTimer);
      this.quakeTimer = null;
    }
    if (this.rootEl) this.rootEl.style.transform = '';
    if (typeof document !== 'undefined') {
      const tb = document.getElementById('textBoxMain');
      if (tb) tb.style.transform = '';
      const pixiCanvas = document.getElementById('pixiCanvas');
      if (pixiCanvas) pixiCanvas.style.transform = '';
    }
  }

  public triggerFlip(wipe: number, durationMs: number): void {
    if (!this.flashEl) return;
    const dur = Math.max(120, Math.min(2000, durationMs || 300));
    this.flashEl.style.background = wipe === 2 ? '#ffffff' : '#000000';
    this.flashEl.style.transition = `opacity ${Math.round(dur * 0.45)}ms ease`;
    this.flashEl.style.opacity = '0.88';
    window.setTimeout(() => {
      if (this.flashEl) {
        this.flashEl.style.transition = `opacity ${Math.round(dur * 0.55)}ms ease`;
        this.flashEl.style.opacity = '0';
      }
    }, Math.round(dur * 0.45));
  }

  public setAudioVolume(channel: string, volume: number, _durationMs: number): void {
    try {
      if (channel === 'bgm') {
        const bgmEl = document.getElementById('currentBGM') as HTMLAudioElement | null;
        if (bgmEl) bgmEl.volume = Math.max(0, Math.min(1, volume));
      } else {
        document.querySelectorAll('audio').forEach((a) => {
          if (a.id !== 'currentBGM') {
            a.volume = Math.max(0, Math.min(1, volume));
          }
        });
      }
    } catch {
      // Ignore
    }
  }

  public async showGlossaryPopup(id: string): Promise<void> {
    await this.ensureGlossaryLoaded();
    const entry = this.glossaryMap[id];
    if (!entry) return;
    this.closeGlossaryPopup();

    const mask = document.createElement('div');
    mask.id = 'lmGlossaryPopup';
    mask.style.cssText =
      'position:fixed;inset:0;z-index:1200;background:rgba(4,4,10,0.68);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:20px;';
    mask.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target === mask) this.closeGlossaryPopup();
    });
    mask.addEventListener('mousedown', (e) => e.stopPropagation());

    const card = document.createElement('div');
    card.style.cssText =
      'max-width:560px;width:100%;max-height:76vh;overflow-y:auto;background:linear-gradient(160deg,#181422,#101018);border:1px solid rgba(255,211,122,0.45);border-radius:10px;padding:20px 24px;color:#f4f0e8;box-shadow:0 20px 60px rgba(0,0,0,0.65);font-family:inherit;';

    const header = document.createElement('div');
    header.style.cssText = 'display:flex;justify-content:space-between;align-items:baseline;gap:12px;border-bottom:1px solid rgba(255,211,122,0.25);padding-bottom:10px;margin-bottom:12px;';

    const titleWrap = document.createElement('div');
    const title = document.createElement('span');
    title.textContent = entry.term || entry.termJp || '词条';
    title.style.cssText = 'font-size:20px;font-weight:700;color:#ffd37a;';
    titleWrap.appendChild(title);
    if (entry.reading) {
      const rd = document.createElement('span');
      rd.textContent = ` （${entry.reading}）`;
      rd.style.cssText = 'font-size:13px;color:#b8b0a0;';
      titleWrap.appendChild(rd);
    }

    const closeBtn = document.createElement('button');
    closeBtn.textContent = '关闭 (Esc)';
    closeBtn.style.cssText =
      'background:rgba(255,255,255,0.08);color:#f4f0e8;border:1px solid rgba(255,255,255,0.2);border-radius:6px;padding:4px 10px;cursor:pointer;font-size:13px;';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.closeGlossaryPopup();
    });

    header.appendChild(titleWrap);
    header.appendChild(closeBtn);

    const desc = document.createElement('div');
    desc.textContent = entry.desc;
    desc.style.cssText = 'font-size:15px;line-height:1.75;white-space:pre-wrap;color:#e6e0d4;';

    card.appendChild(header);
    card.appendChild(desc);
    mask.appendChild(card);
    document.body.appendChild(mask);
    this.glossaryEl = mask;
  }

  public closeGlossaryPopup(): void {
    this.glossaryEl?.remove();
    this.glossaryEl = null;
  }

  public openInputPopup(title: string, defaultValue: string, onSubmit: (val: string) => void): void {
    this.closeInputPopup();
    const mask = document.createElement('div');
    mask.id = 'lmInputOverlay';
    mask.style.cssText =
      'position:fixed;inset:0;z-index:1300;background:rgba(6,6,14,0.78);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:20px;';
    mask.addEventListener('click', (e) => e.stopPropagation());
    mask.addEventListener('keydown', (e) => e.stopPropagation());

    const box = document.createElement('div');
    box.style.cssText =
      'max-width:420px;width:100%;background:#181422;border:1px solid rgba(210,120,140,0.45);border-radius:10px;padding:22px;color:#fff;box-shadow:0 18px 50px rgba(0,0,0,0.65);';

    const h = document.createElement('div');
    h.textContent = title || '请输入';
    h.style.cssText = 'font-size:18px;font-weight:700;margin-bottom:14px;color:#ffd8df;';

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = defaultValue || '';
    inp.style.cssText =
      'width:100%;box-sizing:border-box;padding:10px 12px;border-radius:6px;border:1px solid rgba(255,255,255,0.28);background:#0f0d16;color:#fff;font-size:16px;margin-bottom:16px;';

    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;justify-content:flex-end;gap:10px;';

    const okBtn = document.createElement('button');
    okBtn.textContent = '确定';
    okBtn.style.cssText =
      'padding:8px 20px;border-radius:6px;border:none;background:#a8243a;color:#fff;font-size:15px;font-weight:600;cursor:pointer;';
    const submit = () => {
      const val = inp.value.trim() || defaultValue || '';
      this.closeInputPopup();
      onSubmit(val);
    };
    okBtn.addEventListener('click', submit);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submit();
    });

    btnRow.appendChild(okBtn);
    box.appendChild(h);
    box.appendChild(inp);
    box.appendChild(btnRow);
    mask.appendChild(box);
    document.body.appendChild(mask);
    this.inputEl = mask;
    window.setTimeout(() => inp.focus(), 30);
  }

  public closeInputPopup(): void {
    this.inputEl?.remove();
    this.inputEl = null;
  }

  private rebuildDom(): void {
    if (!this.rootEl) return;
    for (const el of this.nodeMap.values()) el.remove();
    this.nodeMap.clear();
    for (const v of this.movieMap.values()) {
      v.pause();
      v.remove();
    }
    this.movieMap.clear();
    for (const ly of Object.values(this.state.layers)) {
      this.ensureNode(ly, 0);
    }
    for (const mv of Object.values(this.state.movies)) {
      this.mountMovie(mv);
    }
  }

  private ensureNode(ly: ILmLayerState, durationMs: number): void {
    if (!this.rootEl) return;
    let el = this.nodeMap.get(ly.slot);
    if (el) {
      el.remove();
      this.nodeMap.delete(ly.slot);
    }
    if (ly.kind === 'img' && ly.src) {
      const img = document.createElement('img');
      img.src = ly.src;
      img.alt = '';
      img.draggable = false;
      el = img;
    } else if (ly.kind === 'box') {
      const div = document.createElement('div');
      div.style.background = ly.color || '#000000';
      el = div;
    } else if (ly.kind === 'caption') {
      const div = document.createElement('div');
      div.textContent = ly.text || '';
      div.style.color = ly.color || '#ffffff';
      div.style.fontSize = `${((ly.fontSize || 24) / this.stageH) * 100}cqh`;
      div.style.textAlign = ly.align || 'left';
      div.style.textShadow = '0 2px 6px rgba(0,0,0,0.85)';
      div.style.whiteSpace = 'pre-wrap';
      el = div;
    } else if (ly.kind === 'lcm') {
      const div = document.createElement('div');
      div.dataset.lcmId = ly.lcmId || '';
      div.style.overflow = 'hidden';
      el = div;
    } else {
      return;
    }

    el.dataset.lmSlot = ly.slot;
    el.style.position = 'absolute';
    el.style.pointerEvents = 'none';
    el.style.transformOrigin = 'top left';
    this.rootEl.appendChild(el);
    this.nodeMap.set(ly.slot, el);

    if (durationMs > 0 && ly.alpha > 0) {
      const targetAlpha = ly.alpha;
      ly.alpha = 0;
      this.syncNodeStyle(ly);
      ly.alpha = targetAlpha;
      el.style.transition = `opacity ${durationMs}ms ease`;
      const targetEl = el;
      requestAnimationFrame(() => {
        if (this.nodeMap.get(ly.slot) === targetEl) {
          targetEl.style.opacity = String(targetAlpha);
        }
      });
    } else {
      this.syncNodeStyle(ly);
    }
  }

  private syncNodeStyle(ly: ILmLayerState): void {
    const el = this.nodeMap.get(ly.slot);
    if (!el) return;
    el.style.left = `${(ly.x / this.stageW) * 100}%`;
    el.style.top = `${(ly.y / this.stageH) * 100}%`;
    if (ly.w > 0) el.style.width = `${(ly.w / this.stageW) * 100}%`;
    if (ly.h > 0) el.style.height = `${(ly.h / this.stageH) * 100}%`;
    el.style.zIndex = String(Math.max(0, Math.min(45, ly.priority)));
    el.style.opacity = String(ly.visible ? ly.alpha : 0);
    el.style.display = ly.visible ? '' : 'none';
    el.style.transform = `scale(${ly.scaleX}, ${ly.scaleY}) rotate(${ly.angle}deg)`;
  }

  private mountMovie(mv: ILmMovieState): void {
    if (!this.movieRootEl) return;
    const old = this.movieMap.get(mv.slot);
    if (old) {
      old.pause();
      old.remove();
    }
    const v = document.createElement('video');
    v.src = mv.src;
    v.loop = mv.loop;
    v.muted = true;
    v.playsInline = true;
    v.autoplay = true;
    v.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;pointer-events:none;' +
      `opacity:${mv.alpha};z-index:${Math.max(1, Math.min(60, mv.priority))};` +
      (mv.blend ? `mix-blend-mode:${mv.blend};` : '');
    this.movieRootEl.appendChild(v);
    this.movieMap.set(mv.slot, v);
    void v.play().catch(() => {});
  }

  private startLoop(): void {
    const tick = (now: number) => {
      // 1. Update active PropMotion tweens
      if (this.tweens.length > 0) {
        const remain: IActiveTween[] = [];
        for (const tw of this.tweens) {
          const ly = this.state.layers[tw.slot];
          if (!ly) continue;
          const p = Math.min(1, (now - tw.startMs) / tw.durationMs);
          const ep = easeProgress(p, tw.ease);
          (ly as any)[tw.prop] = tw.from + (tw.to - tw.from) * ep;
          this.syncNodeStyle(ly);
          if (p < 1) remain.push(tw);
        }
        this.tweens = remain;
      }

      // 2. Drive active LiveCinema (.lcm) animations at 30fps logical clock
      for (const ly of Object.values(this.state.layers)) {
        if (ly.kind !== 'lcm' || !ly.lcmId) continue;
        const def = this.lcmDefs[ly.lcmId];
        const host = this.nodeMap.get(ly.slot);
        if (!def || !host) continue;
        if (!ly.startedAt) ly.startedAt = now;
        const elapsedSec = (now - ly.startedAt) / 1000;
        const rawFrame = elapsedSec * (def.fps || 30);
        const total = Math.max(1, def.totalFrames || 1);
        const frame = ly.loop ? rawFrame % total : Math.min(rawFrame, total - 0.01);

        // Lazy-build child layer DOM elements inside LCM container
        if (host.dataset.built !== ly.lcmId) {
          host.innerHTML = '';
          host.dataset.built = ly.lcmId;
          const cw = def.w || this.stageW;
          const ch = def.h || this.stageH;
          if (ly.w <= 0) {
            ly.w = cw;
            ly.h = ch;
            const pos = computeAlignedPos(ly.alignX, ly.alignY, cw, ch, ly.x, ly.y, this.stageW, this.stageH);
            ly.x = pos.x;
            ly.y = pos.y;
            this.syncNodeStyle(ly);
          }
          def.layers.forEach((sub, idx) => {
            if (sub.type === 'img' && sub.src) {
              const img = document.createElement('img');
              img.src = sub.src;
              img.alt = '';
              img.dataset.lcmIdx = String(idx);
              img.style.cssText = 'position:absolute;transform-origin:top left;pointer-events:none;display:none;';
              host.appendChild(img);
            } else if (sub.type === 'rect') {
              const r = document.createElement('div');
              r.dataset.lcmIdx = String(idx);
              r.style.cssText = `position:absolute;background:${sub.color || '#000'};pointer-events:none;display:none;`;
              host.appendChild(r);
            } else if (sub.type === 'text' && sub.text) {
              const t = document.createElement('div');
              t.textContent = sub.text;
              t.dataset.lcmIdx = String(idx);
              t.style.cssText = `position:absolute;color:#fff;font-size:${sub.fontSize || 24}px;text-shadow:0 2px 6px rgba(0,0,0,0.85);white-space:pre;pointer-events:none;display:none;`;
              host.appendChild(t);
            }
          });
        }

        const cw = def.w || this.stageW;
        const ch = def.h || this.stageH;
        host.querySelectorAll('[data-lcm-idx]').forEach((child) => {
          const idx = Number((child as HTMLElement).dataset.lcmIdx);
          const sub = def.layers[idx];
          if (!sub) return;
          const el = child as HTMLElement;
          if (frame < sub.start || frame > sub.start + sub.dur) {
            el.style.display = 'none';
            return;
          }
          const t = sub.dur > 0 ? Math.max(0, Math.min(1, (frame - sub.start) / sub.dur)) : 0;
          const x = (sub.x1 ?? 0) + ((sub.x2 ?? sub.x1 ?? 0) - (sub.x1 ?? 0)) * t;
          const y = (sub.y1 ?? 0) + ((sub.y2 ?? sub.y1 ?? 0) - (sub.y1 ?? 0)) * t;
          el.style.display = '';
          el.style.left = `${(x / cw) * 100}%`;
          el.style.top = `${(y / ch) * 100}%`;
          el.style.zIndex = String(sub.z || idx);
          if (sub.type === 'img') {
            const sx = (sub.sx1 ?? 1) + ((sub.sx2 ?? sub.sx1 ?? 1) - (sub.sx1 ?? 1)) * t;
            const sy = (sub.sy1 ?? 1) + ((sub.sy2 ?? sub.sy1 ?? 1) - (sub.sy1 ?? 1)) * t;
            const ang = (sub.ang1 ?? 0) + ((sub.ang2 ?? sub.ang1 ?? 0) - (sub.ang1 ?? 0)) * t;
            const a = (sub.a1 ?? 1) + ((sub.a2 ?? sub.a1 ?? 1) - (sub.a1 ?? 1)) * t;
            el.style.opacity = String(Math.max(0, Math.min(1, a)));
            if (sub.nw) el.style.width = `${(sub.nw / cw) * 100}%`;
            if (sub.nh) el.style.height = `${(sub.nh / ch) * 100}%`;
            el.style.transform = `scale(${sx}, ${sy}) rotate(${ang}deg)`;
          } else if (sub.type === 'rect') {
            const w = (sub.w1 ?? cw) + ((sub.w2 ?? sub.w1 ?? cw) - (sub.w1 ?? cw)) * t;
            const h = (sub.h1 ?? ch) + ((sub.h2 ?? sub.h1 ?? ch) - (sub.h1 ?? ch)) * t;
            el.style.width = `${(w / cw) * 100}%`;
            el.style.height = `${(h / ch) * 100}%`;
          }
        });
      }

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }
}

export const lmStagePlugin = (options?: ILiveMakerStageOptions): WebGALPlugin<ILmStageState> => {
  const stageW = options?.stageWidth ?? DEFAULT_STAGE_W;
  const stageH = options?.stageHeight ?? DEFAULT_STAGE_H;
  const renderer = new LmStageRenderer(options);

  return {
    name: 'lm-stage',
    stateSlice: {
      key: SLICE_KEY,
      initialState: () => defaultState(),
      serialize: (s) => ({
        layers: s.layers,
        movies: s.movies,
        textboxMode: s.textboxMode,
        textboxVisible: s.textboxVisible,
      }),
      deserialize: (raw) => {
        const next = raw && typeof raw === 'object' ? (raw as ILmStageState) : defaultState();
        renderer.setState(next);
        return next;
      },
    },
    setup() {
      renderer.mount();
    },
    dispose() {
      renderer.dispose();
    },
    commands: {
      lmStageReset: {
        autoNext: true,
        execute(_args, ctx: ICommandExecContext) {
          renderer.reset();
          ctx.setPluginState(SLICE_KEY, () => defaultState());
        },
      },
      lmLayerCreate: {
        autoNext: true,
        execute(args, ctx) {
          const slot = String(args.slot || 'cg');
          const src = String(args.src || '');
          const w = Number(args.w || 0);
          const h = Number(args.h || 0);
          const pos = computeAlignedPos(
            String(args.alignX || 'C'),
            String(args.alignY || 'C'),
            w || stageW,
            h || stageH,
            Number(args.x || 0),
            Number(args.y || 0),
            stageW,
            stageH,
          );
          if (args.isBg) {
            renderer.deleteLayer(slot, 0);
            ctx.setPluginState(SLICE_KEY, () => renderer.getState());
            return;
          }
          renderer.upsertLayer(
            {
              slot,
              kind: 'img',
              src,
              x: pos.x,
              y: pos.y,
              w: w || 0,
              h: h || 0,
              scaleX: 1,
              scaleY: 1,
              angle: 0,
              alpha: args.alpha === undefined ? 1 : Number(args.alpha),
              visible: true,
              priority: Number(args.priority ?? 10),
              isBg: false,
            },
            Number(args.duration || 0),
          );
          ctx.setPluginState(SLICE_KEY, () => renderer.getState());
        },
      },
      lmLayerChange: {
        autoNext: true,
        execute(args, ctx) {
          const slot = String(args.slot || '000');
          if (slot === '000' || slot === 'bg' || slot === '背景') {
            renderer.deleteLayer(slot, 0);
            ctx.setPluginState(SLICE_KEY, () => renderer.getState());
            return;
          }
          const existing = renderer.getState().layers[slot];
          const w = Number(args.w || existing?.w || 0);
          const h = Number(args.h || existing?.h || 0);
          renderer.upsertLayer(
            {
              slot,
              kind: 'img',
              src: String(args.src || existing?.src || ''),
              x: existing ? existing.x : (stageW - w) / 2,
              y: existing ? existing.y : (stageH - h) / 2,
              w,
              h,
              scaleX: existing?.scaleX ?? 1,
              scaleY: existing?.scaleY ?? 1,
              angle: existing?.angle ?? 0,
              alpha: args.alpha === undefined ? existing?.alpha ?? 1 : Number(args.alpha),
              visible: true,
              priority: existing?.priority ?? 10,
            },
            Number(args.duration || 0),
          );
          ctx.setPluginState(SLICE_KEY, () => renderer.getState());
        },
      },
      lmLayerDelete: {
        autoNext: true,
        execute(args, ctx) {
          renderer.deleteLayer(String(args.slot || ''), Number(args.duration || 0));
          ctx.setPluginState(SLICE_KEY, () => renderer.getState());
        },
      },
      lmBox: {
        autoNext: true,
        execute(args, ctx) {
          const slot = String(args.slot || 'box');
          renderer.upsertLayer(
            {
              slot,
              kind: 'box',
              color: String(args.color || '#000000'),
              x: Number(args.x || 0),
              y: Number(args.y || 0),
              w: Number(args.w || stageW),
              h: Number(args.h || stageH),
              scaleX: 1,
              scaleY: 1,
              angle: 0,
              alpha: args.alpha === undefined ? 1 : Number(args.alpha),
              visible: true,
              priority: Number(args.priority ?? 5),
            },
            Number(args.duration || 0),
          );
          ctx.setPluginState(SLICE_KEY, () => renderer.getState());
        },
      },
      lmCaption: {
        autoNext: true,
        execute(args, ctx) {
          const slot = String(args.slot || 'cap');
          renderer.upsertLayer(
            {
              slot,
              kind: 'caption',
              text: String(args.text || ''),
              x: Number(args.x || 0),
              y: Number(args.y || 0),
              w: Number(args.w || stageW),
              h: Number(args.h || 60),
              fontSize: Number(args.fontSize || 24),
              color: String(args.color || '#ffffff'),
              align: String(args.align || 'left'),
              scaleX: 1,
              scaleY: 1,
              angle: 0,
              alpha: args.alpha === undefined ? 1 : Number(args.alpha),
              visible: true,
              priority: Number(args.priority ?? 25),
            },
            0,
          );
          ctx.setPluginState(SLICE_KEY, () => renderer.getState());
        },
      },
      lmCinema: {
        autoNext: true,
        execute(args, ctx) {
          const slot = String(args.slot || 'lcm');
          renderer.upsertLayer(
            {
              slot,
              kind: 'lcm',
              lcmId: String(args.lcmId || ''),
              x: Number(args.x || 0),
              y: Number(args.y || 0),
              w: 0,
              h: 0,
              alignX: String(args.alignX || 'C'),
              alignY: String(args.alignY || 'C'),
              scaleX: 1,
              scaleY: 1,
              angle: 0,
              alpha: 1,
              visible: true,
              priority: Number(args.priority ?? 15),
              loop: Boolean(args.loop),
              startedAt: performance.now(),
            },
            Number(args.duration || 0),
          );
          ctx.setPluginState(SLICE_KEY, () => renderer.getState());
        },
      },
      lmCinemaStop: {
        autoNext: true,
        execute(args, ctx) {
          renderer.deleteLayer(String(args.slot || ''), 0);
          ctx.setPluginState(SLICE_KEY, () => renderer.getState());
        },
      },
      lmMovie: {
        autoNext: true,
        execute(args, ctx) {
          renderer.addMovie({
            slot: String(args.slot || 'default'),
            src: String(args.src || ''),
            loop: Boolean(args.loop),
            zoom: Number(args.zoom || 100),
            alignX: String(args.alignX || 'C'),
            alignY: String(args.alignY || 'C'),
            priority: Number(args.priority ?? 50),
            alpha: args.alpha === undefined ? 1 : Number(args.alpha),
            blend: args.blend ? String(args.blend) : undefined,
          });
          ctx.setPluginState(SLICE_KEY, () => renderer.getState());
        },
      },
      lmMovieStop: {
        autoNext: true,
        execute(args, ctx) {
          renderer.stopMovie(args.slot ? String(args.slot) : '*');
          ctx.setPluginState(SLICE_KEY, () => renderer.getState());
        },
      },
      lmSetProp: {
        autoNext: true,
        execute(args, ctx) {
          renderer.setProp(String(args.target || ''), Number(args.propId || 0), args.value);
          ctx.setPluginState(SLICE_KEY, () => renderer.getState());
        },
      },
      lmMotion: {
        autoNext: true,
        execute(args, ctx) {
          renderer.startMotion(
            String(args.target || ''),
            Number(args.propId || 0),
            Number(args.value || 0),
            Number(args.duration || 0),
            String(args.ease || 'NORMAL'),
          );
          ctx.setPluginState(SLICE_KEY, () => renderer.getState());
        },
      },
      lmQuake: {
        autoNext: true,
        execute(args) {
          renderer.triggerQuake(
            String(args.targets || 'stage'),
            Number(args.x || 10),
            Number(args.y || 10),
            Number(args.duration || 400),
            Number(args.period || 30),
          );
        },
      },
      lmQuakeStop: {
        autoNext: true,
        execute(args) {
          renderer.stopQuake(Number(args.duration || 0));
        },
      },
      lmFlip: {
        autoNext: true,
        execute(args) {
          renderer.triggerFlip(Number(args.wipe || 0), Number(args.duration || 300));
        },
      },
      lmAudioVol: {
        autoNext: true,
        execute(args) {
          renderer.setAudioVolume(String(args.channel || 'bgm'), Number(args.volume ?? 1), Number(args.duration || 0));
        },
      },
      lmWaitPlay: {
        autoNext: true,
        execute() {
          // Non-blocking fallback (audio/movie progress continues smoothly in browser)
        },
      },
      lmMediaPlay: {
        autoNext: true,
        execute(args) {
          const playing = args.playing !== false;
          document.querySelectorAll('video').forEach((v) => {
            if (playing) void v.play().catch(() => {});
            else v.pause();
          });
        },
      },
      lmTextbox: {
        autoNext: true,
        execute(args, ctx) {
          renderer.applyTextboxMode(
            String(args.mode || 'lm-standard'),
            args.visible !== false,
            Number(args.duration || 0),
          );
          ctx.setPluginState(SLICE_KEY, () => renderer.getState());
        },
      },
      lmInput: {
        blockingInput: true,
        execute(args, ctx) {
          const varName = String(args.varName || 'lm_player_name');
          const title = String(args.title || '请输入你的名字');
          const defVal = String(args.defaultValue ?? '');
          renderer.openInputPopup(title, defVal, (val) => {
            ctx.resume({
              setVars: { [varName]: val },
            });
          });
        },
      },
    },
  };
};

export const livemakerStagePlugin = lmStagePlugin;
export { lmStageManifest } from './manifest';
