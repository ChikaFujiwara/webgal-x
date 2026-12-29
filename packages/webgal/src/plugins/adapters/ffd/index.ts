/**
 * Main runtime entry for the Littlewitch FFD System 5.010 stage plugin (`ffdStage`).
 * Mounts `#ffd-comic-stage` (logical 800x600) pixel-aligned to `#pixiContianer`,
 * renders comic panels, procedural SVG balloons, particle effects, Date cards, Eyecatches,
 * interactive floating `CSelBalloon` choices, and multi-channel Web Audio mixer.
 */

import type { ICommandExecContext, WebGALPlugin } from '@webgal/compiler/plugin';
import { WebGAL } from '@/Core/WebGAL';
import { FfdActorRuntime } from './actorRuntime';
import { FfdAudioMixer } from './audioMixer';
import { FfdSceneGraph } from './sceneGraph';
import { FFD_STAGE_H, FFD_STAGE_W, FfdNodeData, FfdNodeType } from './types';

export interface IFfdStageOptions {
  /** URL for optional FFD asset map JSON (default: './game/ffd_assets.json'). */
  assetsMapUrl?: string;
  /** URL for optional FFD class definitions JSON (default: './game/ffd_classes.json'). */
  classesMapUrl?: string;
}

const SLICE_KEY = 'ffdStage';

export interface FfdStageState {
  comicMode: boolean;
  nodes: FfdNodeData[];
  audio: ReturnType<FfdAudioMixer['serialize']>;
}

const INITIAL_STATE: FfdStageState = {
  comicMode: false,
  nodes: [],
  audio: [],
};

interface ChoiceItem {
  target: string;
  x: number;
  y: number;
  text: string;
  visited: boolean;
  index: number;
}

class FfdStageController {
  private wrapper: HTMLElement | null = null;
  private stageEl: HTMLElement | null = null;
  private choiceLayer: HTMLElement | null = null;
  private graph: FfdSceneGraph | null = null;
  private actors: FfdActorRuntime | null = null;
  private audio: FfdAudioMixer;
  private assetMap: Record<string, { webPath: string; w?: number; h?: number; kind?: string }> = {};
  private assetLoaded = false;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private comicMode = false;
  private onLayoutChangeBound: () => void;
  private onPointerDownBound: () => void;
  private onVisibilityChangeBound: () => void;
  private onVolumeTickTimer: ReturnType<typeof setInterval> | null = null;
  private activeChoiceCancel: (() => void) | null = null;
  private lastKnownState: FfdStageState = { ...INITIAL_STATE };
  private disposed = false;
  private readonly assetsMapUrl: string;
  private readonly classesMapUrl: string;

  constructor(options?: IFfdStageOptions) {
    this.assetsMapUrl = options?.assetsMapUrl ?? './game/ffd_assets.json';
    this.classesMapUrl = options?.classesMapUrl ?? './game/ffd_classes.json';
    this.audio = new FfdAudioMixer((url) => {
      try {
        const gm = (WebGAL as any)?.galleryManager;
        if (gm && typeof gm.unlockBgm === 'function') {
          const id = url.split('/').pop()?.replace(/\.[^.]+$/, '') || '';
          if (id) gm.unlockBgm(id);
        }
      } catch {}
    });
    this.onLayoutChangeBound = () => this.alignToStage();
    this.onPointerDownBound = () => {
      this.audio.unlockFromGesture();
      if (this.comicMode && this.graph?.hasActiveDecor('*', 'All')) {
        // Click-to-settle handled gracefully without breaking WebGAL advance
      }
    };
    this.onVisibilityChangeBound = () => {
      if (document.hidden) {
        if (this.rafId != null) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
      } else if (!this.disposed && this.rafId == null) {
        this.startLoop();
      }
    };
  }

  public async ensureAssetsLoaded(): Promise<void> {
    if (this.assetLoaded) return;
    this.assetLoaded = true;
    try {
      const res = await fetch(this.assetsMapUrl);
      if (res.ok) {
        this.assetMap = await res.json();
      }
    } catch {}
  }

  public resolveAsset(raw: string): string {
    if (!raw) return '';
    const norm = raw.replace(/\\/g, '/').replace(/^(\.\.\/)+/, '').replace(/^\.\//, '').toLowerCase();
    if (norm.startsWith('game/')) return './' + norm;
    const hit = this.assetMap[norm];
    if (hit?.webPath) return hit.webPath;
    // Try basename lookup inside date/ or eye/
    const bn = norm.split('/').pop() || norm;
    for (const k of [`date/${bn}`, `eye/${bn}`, `em/${bn}`, `face/${bn}`, `back/${bn}`, `general/effect/${bn}`]) {
      if (this.assetMap[k]?.webPath) return this.assetMap[k].webPath;
    }
    return `./game/ffd/${norm}`;
  }

  public ensureMounted(): boolean {
    if (this.stageEl && this.wrapper && this.wrapper.isConnected) {
      return true;
    }
    const pixi = document.getElementById('pixiContianer');
    if (!pixi || !pixi.parentElement) return false;

    // Mount INSIDE #pixiContianer using local coordinates (avoids #root transform double-scaling
    // and guarantees exact z-stacking: above Pixi canvas, below #FullScreenClick/Controls/Backlog/Title!)
    const wrapper = document.createElement('div');
    wrapper.id = 'ffd-comic-stage-wrap';
    wrapper.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none;z-index:10;';
    const stageEl = document.createElement('div');
    stageEl.id = 'ffd-comic-stage';
    stageEl.style.cssText = `position:absolute;left:0;top:0;width:${FFD_STAGE_W}px;height:${FFD_STAGE_H}px;transform-origin:0 0;pointer-events:none;overflow:hidden;`;
    wrapper.appendChild(stageEl);
    pixi.appendChild(wrapper);

    // Mount floating choice overlay inside MainStage at z-index: 8 (above #FullScreenClick=6, below Controls=9/Backlog=10/Title=13)
    const choiceLayer = document.createElement('div');
    choiceLayer.id = 'ffd-choice-layer';
    choiceLayer.style.cssText =
      'position:absolute;left:var(--wg-stage-left,0px);top:var(--wg-stage-top,0px);width:var(--wg-stage-w,100%);height:var(--wg-stage-h,100%);overflow:visible;pointer-events:none;z-index:8;';
    pixi.parentElement.appendChild(choiceLayer);

    this.wrapper = wrapper;
    this.stageEl = stageEl;
    this.choiceLayer = choiceLayer;
    this.graph = new FfdSceneGraph(stageEl, (r) => this.resolveAsset(r));
    this.actors = new FfdActorRuntime(this.graph, this.audio, (r) => this.resolveAsset(r), this.classesMapUrl);
    this.actors.ensureLoaded().catch(() => {});

    this.resizeObserver = new ResizeObserver(() => this.alignToStage());
    this.resizeObserver.observe(pixi);
    window.addEventListener('resize', this.onLayoutChangeBound);
    document.addEventListener('webgal-layout-change', this.onLayoutChangeBound);
    document.addEventListener('pointerdown', this.onPointerDownBound, { capture: true });
    document.addEventListener('visibilitychange', this.onVisibilityChangeBound);

    if (!this.onVolumeTickTimer) {
      this.onVolumeTickTimer = setInterval(() => this.audio.syncMasterVolumes(), 400);
    }

    this.alignToStage();
    this.startLoop();
    return true;
  }

  private alignToStage(): void {
    const pixi = document.getElementById('pixiContianer');
    if (!pixi || !this.wrapper || !this.stageEl) return;
    // Use LOCAL layout dimensions (clientWidth/clientHeight), NOT getBoundingClientRect()
    // which includes #root's viewport transform scale!
    const w = pixi.clientWidth;
    const h = pixi.clientHeight;
    if (w <= 0 || h <= 0) return;

    const scale = Math.min(w / FFD_STAGE_W, h / FFD_STAGE_H);
    const drawW = FFD_STAGE_W * scale;
    const drawH = FFD_STAGE_H * scale;
    const left = (w - drawW) * 0.5;
    const top = (h - drawH) * 0.5;

    this.stageEl.style.left = `${left.toFixed(1)}px`;
    this.stageEl.style.top = `${top.toFixed(1)}px`;
    this.stageEl.style.transform = `scale(${scale.toFixed(5)})`;
  }

  private startLoop(): void {
    if (this.rafId != null || this.disposed) return;
    const loop = (now: number) => {
      if (this.disposed) return;
      if (this.graph && this.comicMode) {
        this.graph.tick(now);
      }
      // Hide comic wrapper automatically when Title screen is visible
      const showTitle = Boolean((WebGAL as any)?.store?.getState?.()?.GUI?.showTitle);
      if (this.wrapper) {
        this.wrapper.style.display = this.comicMode && !showTitle ? 'block' : 'none';
      }
      if (this.choiceLayer && showTitle) {
        this.choiceLayer.innerHTML = '';
      }
      document.body.classList.toggle('ffd-comic-mode', this.comicMode && !showTitle);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  public setComicMode(on: boolean): void {
    this.comicMode = on;
    document.body.classList.toggle('ffd-comic-mode', on);
    if (this.wrapper) {
      this.wrapper.style.display = on ? 'block' : 'none';
    }
  }

  public reset(mode: string, keepAudio = false): void {
    this.ensureMounted();
    this.cancelChoices();
    if (mode === 'mode_off') {
      this.setComicMode(false);
      return;
    }
    this.setComicMode(true);
    if (mode === 'all' || mode === 'scene') {
      this.actors?.clearAll();
      this.graph?.clearAll();
    }
    if (!keepAudio && (mode === 'all' || mode === 'audio')) {
      this.audio.clear('*');
    }
  }

  public create(type: FfdNodeType, name: string, data: Record<string, any>): void {
    this.ensureMounted();
    this.setComicMode(true);
    // Attach natural dimensions from asset metadata if available
    if (data.image) {
      const norm = String(data.image).replace(/\\/g, '/').replace(/^(\.\.\/)+/, '').toLowerCase();
      const meta = this.assetMap[norm];
      if (meta?.w && meta?.h) {
        if (data.natW == null) data.natW = meta.w;
        if (data.natH == null) data.natH = meta.h;
        if (type === 'image' || type === 'frame') {
          if (data.w == null) data.w = meta.w;
          if (data.h == null) data.h = meta.h;
        }
      }
    }
    this.graph?.createNode(type, name, data);
    if (type === 'object' && data.className) {
      this.actors?.ensureLoaded().then(() => {
        this.actors?.create(name, String(data.className), data.classArgs || {}, data.sceneId);
      }).catch(() => {});
    }
  }

  public enter(to: string, time = 0, effect = 'Fade', step = 'Linear'): void {
    this.ensureMounted();
    this.graph?.enter(to, time, effect, step);
    this.actors?.onEnter(to);
  }

  public exit(to: string, time = 0, effect = 'Fade', step = 'Linear'): void {
    this.ensureMounted();
    this.graph?.exit(to, time, effect, step);
  }

  public del(to: string): void {
    this.ensureMounted();
    this.actors?.destroyPattern(to);
    this.graph?.deletePattern(to);
  }

  public settleIfActive(): void {
    if (this.comicMode && this.graph?.hasActiveDecor('*', 'All')) {
      this.graph.settle('*', 'All');
    }
  }

  public rename(oldName: string, newName: string): void {
    this.ensureMounted();
    this.graph?.rename(oldName, newName);
  }

  public animate(action: string, to: string, data: Record<string, any>): void {
    this.ensureMounted();
    this.graph?.animate(action, to, data);
  }

  public request(to: string, order: string, args: Record<string, any>): void {
    this.ensureMounted();
    this.actors?.request(to, order, args);
    const ord = order.toLowerCase();
    if (ord === 'stop') {
      this.graph?.settle(to);
    }
  }

  public waitDecor(to: string, action: string): void {
    this.ensureMounted();
    if (action && to) {
      // WaitDecor is synced cleanly with next click/wait; keep animations smooth without blocking VM loops
    }
  }

  public showDateCard(month: number, day: number, name: string, _data: Record<string, any>): void {
    this.ensureMounted();
    this.setComicMode(true);
    const rootName = name || 'Date';
    this.graph?.deleteExact(rootName);
    this.graph?.createNode('node', rootName, { x: 400, y: 300, z: 300 });
    const mStr = String(month).padStart(2, '0');
    const d0 = Math.floor(day / 10);
    const d1 = day % 10;
    this.graph?.createNode('image', `${rootName}/logo`, {
      image: 'Date/logo.png',
      x: 0,
      y: -70,
      z: 301,
      ox: 'Center',
      oy: 'Middle',
    });
    this.graph?.createNode('image', `${rootName}/mo`, {
      image: `Date/mo_${mStr}.png`,
      x: -55,
      y: 12,
      z: 302,
      ox: 'Center',
      oy: 'Middle',
    });
    if (d0 > 0) {
      this.graph?.createNode('image', `${rootName}/d0`, {
        image: `Date/num_${d0}a.png`,
        x: 38,
        y: 12,
        z: 302,
        ox: 'Center',
        oy: 'Middle',
      });
    }
    this.graph?.createNode('image', `${rootName}/d1`, {
      image: `Date/num_${d1}a.png`,
      x: d0 > 0 ? 78 : 54,
      y: 12,
      z: 302,
      ox: 'Center',
      oy: 'Middle',
    });
    this.graph?.enter(`${rootName}`, 0, 'Instant');
    this.graph?.enter(`${rootName}/*`, 500, 'Fade');
  }

  public showEyecatch(type: string, _num: number, bBlack: boolean, cBack: string): void {
    this.ensureMounted();
    this.setComicMode(true);
    this.graph?.clearAll();
    const bgColor = cBack || (bBlack ? '#000000' : '#ffffff');
    this.graph?.createNode('color', 'Eye_CO_00', { color: bgColor, x: 0, y: 0, w: 800, h: 600, z: -20, ox: 0, oy: 0 });
    const pref = bBlack ? 'eye/logo' : 'eye/w_logo';
    this.graph?.createNode('image', 'Eye_Logo0', {
      image: `${pref}00.png`,
      x: 400,
      y: 286,
      z: 5,
      ox: 'Center',
      oy: 'Middle',
    });
    this.graph?.createNode('image', 'Eye_Logo1', {
      image: `${pref}10.png`,
      x: 566,
      y: 344,
      z: 6,
      ox: 'Center',
      oy: 'Middle',
    });
    this.graph?.enter('Eye_CO_00', 300, 'Fade');
    this.graph?.enter('Eye_Logo0', 600, type ? 'Expand' : 'Fade');
    this.graph?.enter('Eye_Logo1', 700, 'Fade');
  }

  public handleAudio(op: string, channel: string, data: Record<string, any>): void {
    const o = op.toLowerCase();
    if (o === 'load') {
      const url = this.resolveAsset(String(data.sound || ''));
      this.audio.load(channel, url, String(data.overlap || 'Auto'));
    } else if (o === 'play' || o === 'syncplay') {
      const vol = data.volume != null ? (Number(data.volume) > 1 ? Number(data.volume) / 100 : Number(data.volume)) : undefined;
      const pan = data.pan != null ? Number(data.pan) / 100 : undefined;
      const freq = data.frequency != null ? (Number(data.frequency) > 10 ? Number(data.frequency) / 100 : Number(data.frequency)) : undefined;
      this.audio.play(channel, {
        volume: vol,
        pan,
        frequency: freq,
        flow: data.flow ? String(data.flow) : undefined,
        overlap: data.overlap ? String(data.overlap) : undefined,
      });
    } else if (o === 'volume') {
      const rawV = Number(data.volume ?? 100);
      const vol = rawV > 1 ? rawV / 100 : rawV;
      this.audio.setVolume(channel, vol, Number(data.time ?? 0));
    } else if (o === 'pan') {
      this.audio.setPan(channel, Number(data.pan ?? 0) / 100, Number(data.time ?? 0));
    } else if (o === 'frequency') {
      const rawF = Number(data.frequency ?? 100);
      const freq = rawF > 10 ? rawF / 100 : rawF;
      this.audio.setFrequency(channel, freq, Number(data.time ?? 0));
    } else if (o === 'stop') {
      this.audio.stop(channel);
    } else if (o === 'clear') {
      this.audio.clear(channel);
    }
  }

  public cancelChoices(): void {
    if (this.activeChoiceCancel) {
      const fn = this.activeChoiceCancel;
      this.activeChoiceCancel = null;
      fn();
    }
    if (this.choiceLayer) {
      this.choiceLayer.innerHTML = '';
    }
  }

  public showChoices(
    choices: ChoiceItem[],
    resultVar: string,
    ctx: ICommandExecContext,
  ): void {
    this.ensureMounted();
    this.alignToStage();
    this.cancelChoices();
    if (!this.choiceLayer) {
      ctx.resume({ setVars: { [resultVar]: 0 } });
      return;
    }

    const layer = this.choiceLayer;
    layer.innerHTML = '';

    const inner = document.createElement('div');
    const lw = layer.clientWidth || FFD_STAGE_W;
    const lh = layer.clientHeight || FFD_STAGE_H;
    const scale = Math.min(lw / FFD_STAGE_W, lh / FFD_STAGE_H);
    const drawW = FFD_STAGE_W * scale;
    const drawH = FFD_STAGE_H * scale;
    const left = (lw - drawW) * 0.5;
    const top = (lh - drawH) * 0.5;
    inner.style.cssText = `position:absolute;left:${left.toFixed(1)}px;top:${top.toFixed(1)}px;width:${FFD_STAGE_W}px;height:${FFD_STAGE_H}px;transform-origin:0 0;transform:scale(${scale.toFixed(5)});pointer-events:none;`;
    layer.appendChild(inner);

    const onCleanup = () => {
      inner.remove();
    };
    this.activeChoiceCancel = onCleanup;

    choices.forEach((c, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ffd-sel-balloon${c.visited ? ' is-visited' : ''}`;
      btn.style.left = `${c.x}px`;
      btn.style.top = `${c.y}px`;
      btn.style.pointerEvents = 'auto';
      const cleanText = (c.text || '').replace(/<[^>]+>/g, '\n').replace(/\n+/g, '\n').trim();
      btn.textContent = cleanText || `选项 ${idx + 1}`;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        this.activeChoiceCancel = null;
        inner.remove();
        this.audio.unlockFromGesture();
        const setVars: Record<string, any> = { [resultVar]: c.index };
        ctx.resume({ setVars });
      });
      inner.appendChild(btn);
    });
  }

  public snapshot(): FfdStageState {
    const state: FfdStageState = {
      comicMode: this.comicMode,
      nodes: this.graph ? this.graph.serialize() : [],
      audio: this.audio.serialize(),
    };
    this.lastKnownState = state;
    return state;
  }

  public restore(saved: FfdStageState | null | undefined): void {
    if (typeof document === 'undefined') {
      if (saved) this.lastKnownState = saved;
      return;
    }
    this.ensureMounted();
    this.cancelChoices();
    if (!saved) {
      this.setComicMode(false);
      this.actors?.clearAll();
      this.graph?.clearAll();
      this.audio.clear('*');
      return;
    }
    this.setComicMode(Boolean(saved.comicMode));
    this.actors?.clearAll();
    this.graph?.restore(saved.nodes || []);
    this.audio.restore(saved.audio || []);
    this.lastKnownState = saved;
  }

  public dispose(): void {
    this.disposed = true;
    this.cancelChoices();
    if (this.rafId != null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.onVolumeTickTimer) {
      clearInterval(this.onVolumeTickTimer);
      this.onVolumeTickTimer = null;
    }
    this.resizeObserver?.disconnect();
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', this.onLayoutChangeBound);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('webgal-layout-change', this.onLayoutChangeBound);
      document.removeEventListener('pointerdown', this.onPointerDownBound, { capture: true });
      document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);
    }
    this.wrapper?.remove();
    this.choiceLayer?.remove();
    this.audio.dispose();
    if (typeof document !== 'undefined') {
      document.body.classList.remove('ffd-comic-mode');
    }
  }
}

let sharedController: FfdStageController | null = null;
let sharedOptions: IFfdStageOptions | undefined;

function getController(): FfdStageController {
  if (!sharedController) {
    sharedController = new FfdStageController(sharedOptions);
    sharedController.ensureAssetsLoaded().catch(() => {});
  }
  return sharedController;
}

function safeParseJson<T = Record<string, any>>(raw: unknown, fallback: T): T {
  if (raw == null || raw === '') return fallback;
  if (typeof raw === 'object') return raw as T;
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return fallback;
  }
}

export const ffdStagePlugin = (options?: IFfdStageOptions): WebGALPlugin<FfdStageState> => {
  sharedOptions = options;
  return {
  name: 'ffd-stage',
  stateSlice: {
    key: SLICE_KEY,
    initialState: () => ({ ...INITIAL_STATE }),
    serialize: () => getController().snapshot(),
    deserialize: (saved): FfdStageState => {
      const st = (saved ?? INITIAL_STATE) as FfdStageState;
      getController().restore(st);
      return st;
    },
  },
  setup() {
    getController().ensureAssetsLoaded().catch(() => {});
    (window as any).__FFD_STAGE__ = getController();
  },
  onBeforeForward() {
    // Allow click-to-advance to gracefully settle active comic typing/tweens
    sharedController?.settleIfActive();
  },
  dispose() {
    sharedController?.dispose();
    sharedController = null;
  },
  commands: {
    ffdReset: {
      autoNext: true,
      execute(args) {
        getController().reset(String(args.mode ?? 'scene'), Boolean(args.keepAudio));
      },
    },
    ffdCreate: {
      autoNext: true,
      execute(args) {
        const type = String(args.type ?? 'node') as FfdNodeType;
        const name = String(args.name ?? '');
        const data = safeParseJson(args.data, {});
        getController().create(type, name, data);
      },
    },
    ffdEnter: {
      autoNext: true,
      execute(args) {
        getController().enter(
          String(args.to ?? '*'),
          Number(args.time ?? 0),
          String(args.effect ?? 'Fade'),
          String(args.step ?? 'Linear'),
        );
      },
    },
    ffdExit: {
      autoNext: true,
      execute(args) {
        getController().exit(
          String(args.to ?? '*'),
          Number(args.time ?? 0),
          String(args.effect ?? 'Fade'),
          String(args.step ?? 'Linear'),
        );
      },
    },
    ffdDelete: {
      autoNext: true,
      execute(args) {
        getController().del(String(args.to ?? ''));
      },
    },
    ffdRename: {
      autoNext: true,
      execute(args) {
        getController().rename(String(args.oldName ?? ''), String(args.newName ?? ''));
      },
    },
    ffdAnimate: {
      autoNext: true,
      execute(args) {
        getController().animate(
          String(args.action ?? ''),
          String(args.to ?? '*'),
          safeParseJson(args.data, {}),
        );
      },
    },
    ffdRequest: {
      autoNext: true,
      execute(args) {
        getController().request(
          String(args.to ?? '*'),
          String(args.order ?? ''),
          safeParseJson(args.args, {}),
        );
      },
    },
    ffdWaitDecor: {
      autoNext: true,
      execute(args) {
        getController().waitDecor(String(args.to ?? '*'), String(args.action ?? 'All'));
      },
    },
    ffdSelect: {
      blockingInput: true,
      execute(args, ctx) {
        const choices = safeParseJson<ChoiceItem[]>(args.choices, []);
        const resultVar = String(args.resultVar ?? 'play_nSelectNumber');
        getController().showChoices(choices, resultVar, ctx);
      },
    },
    ffdAudio: {
      autoNext: true,
      execute(args) {
        getController().handleAudio(
          String(args.op ?? ''),
          String(args.channel ?? '*'),
          safeParseJson(args.data, {}),
        );
      },
    },
    ffdEyecatch: {
      autoNext: true,
      execute(args) {
        getController().showEyecatch(
          String(args.type ?? ''),
          Number(args.number ?? 0),
          args.bBlack !== false,
          String(args.cBack ?? ''),
        );
      },
    },
    ffdDate: {
      autoNext: true,
      execute(args) {
        getController().showDateCard(
          Number(args.month ?? 1),
          Number(args.day ?? 1),
          String(args.name ?? 'Date'),
          safeParseJson(args.data, {}),
        );
      },
    },
  },
  };
};

export { ffdStageManifest } from './manifest';
