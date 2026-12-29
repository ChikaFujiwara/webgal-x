import type { IPluginRuntimeContext, WebGALPlugin } from '@webgal/compiler/plugin';
import { WebGAL } from '@/Core/WebGAL';

export interface IBgiStageOptions {}

export interface IBgiShakeEntry {
  amp: number;
  startedAt: number;
  decayStartAt: number;
  decayMs: number;
}

export interface IBgiAnimFrame {
  dur: number;
  dx?: number;
  dy?: number;
  rot?: number;
  scale?: number;
  alpha?: number;
  ease?: string;
}

export interface IBgiAnimEntry {
  frames: IBgiAnimFrame[];
  loop: boolean;
  startedAt: number;
  done?: boolean;
  elapsedMs?: number;
  startDx?: number;
  startDy?: number;
  startRot?: number;
  startScale?: number;
  startAlpha?: number;
}

export interface IBgiPulseEntry {
  periodMs: number;
  ampY: number;
  ampScale: number;
  startedAt: number;
  elapsedMs?: number;
  fadeStartAt: number;
  fadeMs: number;
  stopping: boolean;
}

export interface IBgiOnceEntry {
  endImg: string;
  durMs: number;
  done: boolean;
}

export interface IBgiStageState {
  masks: Record<string, string>;
  shakes: Record<string, IBgiShakeEntry>;
  anims: Record<string, IBgiAnimEntry>;
  pulses: Record<string, IBgiPulseEntry>;
  oneshots: Record<string, IBgiOnceEntry>;
}

interface IActiveOneshot {
  startedAt: number;
  gifReset: boolean;
  endImg: string;
  durMs: number;
  lastVideoTime?: number;
}

interface IManagedMask {
  url: string;
  sprite: any;
  container: any;
}

const SLICE_KEY = 'bgiStage';

function easeValue(t: number, ease?: string): number {
  const x = Math.max(0, Math.min(1, t));
  if (ease === 'easeOut') return 1 - (1 - x) * (1 - x);
  if (ease === 'easeIn') return x * x;
  if (ease === 'easeInOut') return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
  return x;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function cloneState(raw: unknown): IBgiStageState {
  const src = raw && typeof raw === 'object' ? (raw as Partial<IBgiStageState>) : {};
  const now = performance.now();

  const masks: Record<string, string> = {};
  if (src.masks && typeof src.masks === 'object') {
    for (const [k, v] of Object.entries(src.masks)) {
      if (typeof v === 'string' && v) masks[k] = v;
    }
  }

  const shakes: Record<string, IBgiShakeEntry> = {};
  if (src.shakes && typeof src.shakes === 'object') {
    for (const [k, v] of Object.entries(src.shakes)) {
      if (v && typeof v === 'object' && typeof (v as IBgiShakeEntry).amp === 'number') {
        const e = v as IBgiShakeEntry;
        shakes[k] = {
          amp: e.amp,
          startedAt: typeof e.startedAt === 'number' ? e.startedAt : now,
          decayStartAt: typeof e.decayStartAt === 'number' ? e.decayStartAt : 0,
          decayMs: typeof e.decayMs === 'number' ? e.decayMs : 0,
        };
      }
    }
  }

  const anims: Record<string, IBgiAnimEntry> = {};
  if (src.anims && typeof src.anims === 'object') {
    for (const [k, v] of Object.entries(src.anims)) {
      if (v && typeof v === 'object' && Array.isArray((v as IBgiAnimEntry).frames)) {
        const a = v as IBgiAnimEntry;
        const elapsedMs = typeof a.elapsedMs === 'number' && Number.isFinite(a.elapsedMs) ? Math.max(0, a.elapsedMs) : undefined;
        anims[k] = {
          frames: a.frames.map((f) => ({ ...f })),
          loop: Boolean(a.loop),
          startedAt: elapsedMs !== undefined ? now - elapsedMs : typeof a.startedAt === 'number' ? a.startedAt : now,
          ...(a.done ? { done: true } : {}),
          ...(elapsedMs !== undefined ? { elapsedMs } : {}),
          ...(typeof a.startDx === 'number' ? { startDx: a.startDx } : {}),
          ...(typeof a.startDy === 'number' ? { startDy: a.startDy } : {}),
          ...(typeof a.startRot === 'number' ? { startRot: a.startRot } : {}),
          ...(typeof a.startScale === 'number' ? { startScale: a.startScale } : {}),
          ...(typeof a.startAlpha === 'number' ? { startAlpha: a.startAlpha } : {}),
        };
      }
    }
  }

  const pulses: Record<string, IBgiPulseEntry> = {};
  if (src.pulses && typeof src.pulses === 'object') {
    for (const [k, v] of Object.entries(src.pulses)) {
      if (v && typeof v === 'object' && typeof (v as IBgiPulseEntry).periodMs === 'number') {
        const p = v as IBgiPulseEntry;
        const elapsedMs = typeof p.elapsedMs === 'number' && Number.isFinite(p.elapsedMs) ? Math.max(0, p.elapsedMs) : undefined;
        pulses[k] = {
          periodMs: p.periodMs,
          ampY: typeof p.ampY === 'number' ? p.ampY : 0,
          ampScale: typeof p.ampScale === 'number' ? p.ampScale : 0,
          startedAt: elapsedMs !== undefined ? now - elapsedMs : typeof p.startedAt === 'number' ? p.startedAt : now,
          ...(elapsedMs !== undefined ? { elapsedMs } : {}),
          fadeStartAt: typeof p.fadeStartAt === 'number' ? p.fadeStartAt : 0,
          fadeMs: typeof p.fadeMs === 'number' ? p.fadeMs : 0,
          stopping: Boolean(p.stopping),
        };
      }
    }
  }

  const oneshots: Record<string, IBgiOnceEntry> = {};
  if (src.oneshots && typeof src.oneshots === 'object') {
    for (const [k, v] of Object.entries(src.oneshots)) {
      if (v && typeof v === 'object' && typeof (v as IBgiOnceEntry).endImg === 'string' && (v as IBgiOnceEntry).endImg) {
        const o = v as IBgiOnceEntry;
        oneshots[k] = {
          endImg: o.endImg,
          durMs: typeof o.durMs === 'number' ? o.durMs : 0,
          done: o.done !== false,
        };
      }
    }
  }

  return { masks, shakes, anims, pulses, oneshots };
}

function getPixiStage(): any {
  return (WebGAL as any)?.gameplay?.pixiStage ?? null;
}

export const bgiStagePlugin = (_options?: IBgiStageOptions): WebGALPlugin<IBgiStageState> => {
  let runtimeCtx: IPluginRuntimeContext<IBgiStageState> | null = null;
  let attachedApp: any = null;
  let attachTimer: number | null = null;
  let rafId: number | null = null;
  const managedMasks = new Map<string, IManagedMask>();
  const loadingMasks = new Set<string>();
  const activeOneshots = new Map<string, IActiveOneshot>();
  const loadingOneshots = new Set<string>();
  const activeVideos = new Map<string, { video: HTMLVideoElement; baseTex: any; lastTime: number }>();
  const shiftedSprites = new Set<string>();
  const scaledSprites = new Set<string>();

  const releaseMaskEntry = (key: string, entry: IManagedMask) => {
    try {
      if (entry.container && !entry.container.destroyed) {
        if (entry.container.mask === entry.sprite) {
          entry.container.mask = null;
        }
        entry.container.visible = true;
      }
    } catch {
      // Container may already be destroyed
    }
    try {
      if (entry.sprite && !entry.sprite.destroyed) {
        entry.sprite.parent?.removeChild(entry.sprite);
        entry.sprite.destroy();
      }
    } catch {
      // Sprite may already be destroyed
    }
    managedMasks.delete(key);
  };

  const resetSpriteRest = (key: string, resetPos = true, resetScale = false) => {
    const pixiStage = getPixiStage();
    if (!pixiStage) return;
    if (key === 'stage-main') {
      if (resetPos && pixiStage.mainStageContainer?.position) {
        pixiStage.mainStageContainer.position.set(0, 0);
        pixiStage.requestRender?.();
      }
      if (resetPos) shiftedSprites.delete(key);
      return;
    }
    const stageHeight = typeof pixiStage.stageHeight === 'number' ? pixiStage.stageHeight : 720;
    const fig = pixiStage.getStageObjByKey(key);
    const sprite = fig?.pixiContainer?.children?.[0];
    if (sprite && !sprite.destroyed) {
      if (resetPos && sprite.position) {
        sprite.position.set(0, stageHeight / 2);
      }
      if (resetScale && sprite.scale) {
        sprite.scale.set(1, 1);
      }
      pixiStage.requestRender?.();
    }
    if (resetPos) shiftedSprites.delete(key);
    if (resetScale) scaledSprites.delete(key);
  };

  const syncMasks = () => {
    const pixiStage = getPixiStage();
    if (!pixiStage || !runtimeCtx) return;
    const state = runtimeCtx.getState();
    const maskMap = state?.masks ?? {};
    const figures: any[] = pixiStage.getFigureObjects?.() ?? [];
    const seenKeys = new Set<string>();

    for (const fig of figures) {
      if (!fig || fig.isExiting || !fig.pixiContainer || fig.pixiContainer.destroyed) continue;
      const key = String(fig.key ?? '');
      if (!key) continue;
      seenKeys.add(key);

      const maskUrl = maskMap[key];
      const existing = managedMasks.get(key);

      if (!maskUrl || maskUrl === 'none') {
        if (existing) {
          releaseMaskEntry(key, existing);
        }
        continue;
      }

      const req = { url: maskUrl, kind: 'texture' as const };
      const tex = pixiStage.assets?.getReady?.(req);
      if (!tex) {
        fig.pixiContainer.visible = false;
        if (!loadingMasks.has(maskUrl)) {
          loadingMasks.add(maskUrl);
          try {
            pixiStage.assets?.retain?.(`bgi-mask:${maskUrl}`, req);
            void pixiStage.assets
              ?.ensureReady?.(req)
              .then(() => {
                loadingMasks.delete(maskUrl);
                pixiStage.requestRender?.();
              })
              .catch(() => {
                loadingMasks.delete(maskUrl);
              });
          } catch {
            loadingMasks.delete(maskUrl);
          }
        }
        continue;
      }

      const childSprite = fig.pixiContainer.children?.[0];
      if (!childSprite) {
        fig.pixiContainer.visible = false;
        continue;
      }

      let maskSprite: any;
      if (existing && existing.sprite && !existing.sprite.destroyed) {
        maskSprite = existing.sprite;
        if (existing.url !== maskUrl) {
          maskSprite.texture = tex;
          existing.url = maskUrl;
        }
        if (existing.container !== fig.pixiContainer) {
          if (existing.container && !existing.container.destroyed && existing.container.mask === maskSprite) {
            existing.container.mask = null;
          }
          existing.container = fig.pixiContainer;
        }
        if (maskSprite.parent !== pixiStage.mainStageContainer) {
          pixiStage.mainStageContainer?.addChild?.(maskSprite);
        }
      } else {
        const SpriteCtor = childSprite.constructor;
        maskSprite = new SpriteCtor(tex);
        maskSprite.anchor?.set?.(0, 0);
        maskSprite.position?.set?.(0, 0);
        maskSprite.renderable = false;
        maskSprite.zIndex = 0;
        pixiStage.mainStageContainer?.addChild?.(maskSprite);
        managedMasks.set(key, { url: maskUrl, sprite: maskSprite, container: fig.pixiContainer });
      }

      if (fig.pixiContainer.mask !== maskSprite) {
        fig.pixiContainer.mask = maskSprite;
      }
      fig.pixiContainer.visible = true;
    }

    for (const [key, entry] of Array.from(managedMasks.entries())) {
      if (!seenKeys.has(key)) {
        releaseMaskEntry(key, entry);
      }
    }
  };

  const ensureEndTexture = (pixiStage: any, url: string): any => {
    const req = { url, kind: 'texture' as const };
    const tex = pixiStage.assets?.getReady?.(req);
    if (!tex && !loadingOneshots.has(url)) {
      loadingOneshots.add(url);
      try {
        pixiStage.assets?.retain?.(`bgi-once:${url}`, req);
        void pixiStage.assets
          ?.ensureReady?.(req)
          .then(() => {
            loadingOneshots.delete(url);
            pixiStage.requestRender?.();
          })
          .catch(() => {
            loadingOneshots.delete(url);
          });
      } catch {
        loadingOneshots.delete(url);
      }
    }
    return tex;
  };

  const getVideoFromSprite = (sprite: any): { video: HTMLVideoElement; baseTex: any } | null => {
    const baseTex = sprite?.texture?.baseTexture;
    const src = baseTex?.resource?.source;
    if (typeof HTMLVideoElement !== 'undefined' && src instanceof HTMLVideoElement) {
      return { video: src, baseTex };
    }
    return null;
  };

  const syncVideos = (scheduleRaf = true) => {
    const pixiStage = getPixiStage();
    const state = runtimeCtx?.getState();
    const oneshots = state?.oneshots ?? {};
    const figures: any[] = pixiStage?.getFigureObjects?.() ?? [];
    const seenVideoKeys = new Set<string>();

    for (const fig of figures) {
      if (!fig || fig.isExiting || !fig.pixiContainer || fig.pixiContainer.destroyed) continue;
      const key = String(fig.key ?? '');
      if (!key || oneshots[key]) continue;
      const childSprite = fig.pixiContainer.children?.[0];
      if (!childSprite || childSprite.destroyed) continue;
      const vidInfo = getVideoFromSprite(childSprite);
      if (!vidInfo) continue;

      seenVideoKeys.add(key);
      const { video, baseTex } = vidInfo;
      video.muted = true;
      video.playsInline = true;
      video.loop = true;
      if (video.paused) {
        void video.play().catch(() => {
          // Ignore autoplay/abort errors during rapid scene skips
        });
      }
      const prev = activeVideos.get(key);
      activeVideos.set(key, {
        video,
        baseTex,
        lastTime: prev && prev.video === video ? prev.lastTime : -1,
      });
      if (scheduleRaf) {
        ensureRaf();
      }
    }

    const activeVideoEls = new Set<HTMLVideoElement>();
    for (const k of seenVideoKeys) {
      const e = activeVideos.get(k);
      if (e) activeVideoEls.add(e.video);
    }

    for (const [key, entry] of Array.from(activeVideos.entries())) {
      if (!seenVideoKeys.has(key)) {
        if (!activeVideoEls.has(entry.video)) {
          try {
            entry.video.pause();
          } catch {
            // Ignore
          }
        }
        activeVideos.delete(key);
      }
    }
  };

  const syncOneshots = (
    allowStateUpdate: boolean,
  ): { dirty: boolean; oneshots: Record<string, IBgiOnceEntry>; needsRender: boolean } => {
    const pixiStage = getPixiStage();
    const state = runtimeCtx?.getState();
    const oneshots = state?.oneshots ?? {};
    const nextOneshots: Record<string, IBgiOnceEntry> = { ...oneshots };
    let dirty = false;
    let needsRender = false;
    if (!pixiStage || !runtimeCtx) return { dirty, oneshots: nextOneshots, needsRender };

    for (const [key, entry] of Object.entries(oneshots)) {
      if (!entry || !entry.endImg) continue;
      const fig = pixiStage.getStageObjByKey?.(key);
      const sprite = fig?.pixiContainer?.children?.[0];
      if (!fig || fig.isExiting || !sprite || sprite.destroyed) continue;

      const endTex = ensureEndTexture(pixiStage, entry.endImg);
      const res = sprite.texture?.baseTexture?.resource as any;
      const isGif = Boolean(res && Array.isArray(res._frames) && typeof res.stop === 'function');
      const vidInfo = getVideoFromSprite(sprite);
      const isVideo = Boolean(vidInfo);
      const rt = activeOneshots.get(key);

      if (entry.done || !rt) {
        if (isGif) {
          res.loop = false;
          res.stop?.();
        } else if (vidInfo) {
          vidInfo.video.loop = false;
          vidInfo.video.pause();
        }
        if (endTex && sprite.texture !== endTex) {
          sprite.texture = endTex;
          needsRender = true;
        } else if (!endTex && isGif && res._frames.length > 0) {
          const lastFrame = res._frames[res._frames.length - 1];
          const ctx2d = res.source?.getContext?.('2d');
          if (ctx2d && lastFrame?.imageData) {
            ctx2d.putImageData(lastFrame.imageData, 0, 0);
            res.update?.();
            needsRender = true;
          }
        }
        continue;
      }

      if (!rt.gifReset) {
        if (isGif && res._frames.length > 0) {
          res.loop = false;
          res._currentTime = 0;
          const firstFrame = res._frames[0];
          const ctx2d = res.source?.getContext?.('2d');
          if (ctx2d && firstFrame?.imageData) {
            ctx2d.putImageData(firstFrame.imageData, 0, 0);
            res.update?.();
          }
          res.play?.();
          rt.startedAt = performance.now();
          rt.gifReset = true;
          needsRender = true;
        } else if (vidInfo) {
          vidInfo.video.muted = true;
          vidInfo.video.playsInline = true;
          vidInfo.video.loop = false;
          try {
            vidInfo.video.currentTime = 0;
          } catch {
            // Ignore seek failure before metadata
          }
          void vidInfo.video.play().catch(() => {
            // Ignore autoplay/abort errors
          });
          rt.startedAt = performance.now();
          rt.gifReset = true;
          needsRender = true;
        } else if (!isGif && !isVideo) {
          rt.startedAt = performance.now();
          rt.gifReset = true;
        }
      }

      if (rt.gifReset) {
        const elapsed = performance.now() - rt.startedAt;
        if (vidInfo && !vidInfo.video.paused && vidInfo.video.readyState >= 2) {
          const curTime = vidInfo.video.currentTime;
          if (curTime !== rt.lastVideoTime) {
            rt.lastVideoTime = curTime;
            vidInfo.baseTex?.update?.();
            needsRender = true;
          }
        }
        const finished = vidInfo
          ? vidInfo.video.ended || elapsed >= rt.durMs + 300
          : elapsed >= rt.durMs || (isGif && !res._playing);
        if (finished) {
          if (isGif) {
            res.loop = false;
            res.stop?.();
          } else if (vidInfo) {
            vidInfo.video.loop = false;
            vidInfo.video.pause();
          }
          if (endTex && sprite.texture !== endTex) {
            sprite.texture = endTex;
          } else if (!endTex && isGif && res._frames.length > 0) {
            const lastFrame = res._frames[res._frames.length - 1];
            const ctx2d = res.source?.getContext?.('2d');
            if (ctx2d && lastFrame?.imageData) {
              ctx2d.putImageData(lastFrame.imageData, 0, 0);
              res.update?.();
            }
          }
          activeOneshots.delete(key);
          if (allowStateUpdate) {
            nextOneshots[key] = { ...entry, done: true };
            dirty = true;
          }
          needsRender = true;
        }
      }
    }

    if (needsRender) {
      pixiStage.requestRender?.();
    }
    return { dirty, oneshots: nextOneshots, needsRender };
  };

  const hasActiveRafWork = (state: IBgiStageState | undefined | null): boolean => {
    if (!state) return activeOneshots.size > 0 || activeVideos.size > 0;
    const hasActiveAnim = Object.values(state.anims ?? {}).some((a) => !a.done);
    const hasPendingOneshot = activeOneshots.size > 0 || Object.values(state.oneshots ?? {}).some((e) => !e.done);
    return (
      Object.keys(state.shakes ?? {}).length > 0 ||
      hasActiveAnim ||
      Object.keys(state.pulses ?? {}).length > 0 ||
      hasPendingOneshot ||
      activeVideos.size > 0
    );
  };

  const applyAnims = (
    pixiStage: any,
    anims: Record<string, IBgiAnimEntry>,
    now: number,
    allowStateUpdate: boolean,
  ): { dirty: boolean; nextAnims: Record<string, IBgiAnimEntry>; needsRender: boolean; spriteScaleMul: Map<string, number> } => {
    const nextAnims: Record<string, IBgiAnimEntry> = { ...anims };
    const spriteScaleMul = new Map<string, number>();
    let dirty = false;
    let needsRender = false;
    if (!pixiStage) return { dirty, nextAnims, needsRender, spriteScaleMul };

    for (const key of Object.keys(anims)) {
      const entry = nextAnims[key];
      if (!entry || entry.frames.length === 0) {
        if (allowStateUpdate) {
          delete nextAnims[key];
          dirty = true;
        }
        continue;
      }
      const fig = pixiStage?.getStageObjByKey?.(key);
      const container = fig?.pixiContainer;
      if (!container || container.destroyed) continue;

      if (entry.startDx === undefined) {
        entry.startDx = Number.isFinite(container.x) ? container.x : 0;
        entry.startDy = Number.isFinite(container.y) ? container.y : 0;
        entry.startRot = Number.isFinite(container.rotation) ? container.rotation : 0;
        const sp = container.children?.[0];
        entry.startScale = sp?.scale && Number.isFinite(sp.scale.x) ? sp.scale.x : 1;
        entry.startAlpha = Number.isFinite(container.alphaFilterVal) ? container.alphaFilterVal : 1;
      }

      let curDx = entry.startDx ?? 0;
      let curDy = entry.startDy ?? 0;
      let curRot = entry.startRot ?? 0;
      let curScale = entry.startScale ?? 1;
      let curAlpha = entry.startAlpha ?? 1;

      const totalDur = entry.frames.reduce((acc, f) => acc + Math.max(0, f.dur ?? 0), 0);
      let elapsed = now - entry.startedAt;
      let finished = Boolean(entry.done);

      if (totalDur <= 0 || entry.done) {
        const last = entry.frames[entry.frames.length - 1];
        if (last.dx !== undefined) curDx = last.dx;
        if (last.dy !== undefined) curDy = last.dy;
        if (last.rot !== undefined) curRot = last.rot;
        if (last.scale !== undefined) curScale = last.scale;
        if (last.alpha !== undefined) curAlpha = last.alpha;
        finished = !entry.loop;
      } else {
        if (entry.loop) {
          elapsed = ((elapsed % totalDur) + totalDur) % totalDur;
        } else if (elapsed >= totalDur) {
          elapsed = totalDur;
          finished = true;
        } else if (elapsed < 0) {
          elapsed = 0;
        }

        let acc = 0;
        let prevDx = entry.startDx ?? 0;
        let prevDy = entry.startDy ?? 0;
        let prevRot = entry.startRot ?? 0;
        let prevScale = entry.startScale ?? 1;
        let prevAlpha = entry.startAlpha ?? 1;

        for (const frame of entry.frames) {
          const fd = Math.max(0, frame.dur ?? 0);
          const endDx = frame.dx !== undefined ? frame.dx : prevDx;
          const endDy = frame.dy !== undefined ? frame.dy : prevDy;
          const endRot = frame.rot !== undefined ? frame.rot : prevRot;
          const endScale = frame.scale !== undefined ? frame.scale : prevScale;
          const endAlpha = frame.alpha !== undefined ? frame.alpha : prevAlpha;

          if (fd === 0) {
            prevDx = curDx = endDx;
            prevDy = curDy = endDy;
            prevRot = curRot = endRot;
            prevScale = curScale = endScale;
            prevAlpha = curAlpha = endAlpha;
            continue;
          }

          if (elapsed <= acc + fd) {
            const p = easeValue((elapsed - acc) / fd, frame.ease);
            curDx = lerp(prevDx, endDx, p);
            curDy = lerp(prevDy, endDy, p);
            curRot = lerp(prevRot, endRot, p);
            curScale = lerp(prevScale, endScale, p);
            curAlpha = lerp(prevAlpha, endAlpha, p);
            break;
          }

          acc += fd;
          prevDx = curDx = endDx;
          prevDy = curDy = endDy;
          prevRot = curRot = endRot;
          prevScale = curScale = endScale;
          prevAlpha = curAlpha = endAlpha;
        }
      }

      container.x = curDx;
      container.y = curDy;
      container.rotation = curRot;
      container.alphaFilterVal = Math.max(0, Math.min(1, curAlpha));
      spriteScaleMul.set(key, curScale);
      if (!entry.done) {
        needsRender = true;
      }

      if (finished && !entry.done && allowStateUpdate) {
        nextAnims[key] = { ...entry, done: true };
        dirty = true;
      }
    }

    return { dirty, nextAnims, needsRender, spriteScaleMul };
  };

  const prerenderHook = {
    prerender: () => {
      syncMasks();
      syncOneshots(false);
      syncVideos(true);
      const pixiStage = getPixiStage();
      const state = runtimeCtx?.getState();
      if (pixiStage && state) {
        const now = performance.now();
        if (state.anims && Object.keys(state.anims).length > 0) {
          const animRes = applyAnims(pixiStage, state.anims, now, false);
          for (const [key, scaleVal] of animRes.spriteScaleMul.entries()) {
            const pulseEntry = state.pulses?.[key];
            if (pulseEntry) {
              let ampScaleFactor = 1;
              if (pulseEntry.stopping) {
                const t = Math.min(1, (now - pulseEntry.fadeStartAt) / Math.max(1, pulseEntry.fadeMs));
                ampScaleFactor = 1 - t;
              }
              const wave = Math.sin(((now - pulseEntry.startedAt) / Math.max(100, pulseEntry.periodMs)) * Math.PI * 2);
              const mul = 1 + wave * pulseEntry.ampScale * ampScaleFactor;
              const fig = pixiStage?.getStageObjByKey?.(key);
              const sprite = fig?.pixiContainer?.children?.[0];
              if (sprite && !sprite.destroyed) {
                const s = Math.max(0.05, Math.min(5.0, scaleVal * mul));
                sprite.scale?.set?.(s, s);
                scaledSprites.add(key);
              }
            } else if (scaleVal !== 1 || scaledSprites.has(key)) {
              const fig = pixiStage?.getStageObjByKey?.(key);
              const sprite = fig?.pixiContainer?.children?.[0];
              if (sprite && !sprite.destroyed) {
                const s = Math.max(0.05, Math.min(5.0, scaleVal));
                sprite.scale?.set?.(s, s);
                scaledSprites.add(key);
              }
            }
          }
        }
        if (hasActiveRafWork(state)) {
          ensureRaf();
        }
      }
    },
  };

  const ensurePrerenderAttached = () => {
    const pixiStage = getPixiStage();
    const app = pixiStage?.currentApp;
    if (!app) return false;
    if (app === attachedApp) return true;
    if (attachedApp) {
      try {
        attachedApp.renderer?.runners?.prerender?.remove?.(prerenderHook);
      } catch {
        // Ignore stale renderer errors
      }
    }
    try {
      app.renderer?.runners?.prerender?.add?.(prerenderHook);
      attachedApp = app;
      if (attachTimer !== null) {
        window.clearInterval(attachTimer);
        attachTimer = null;
      }
      return true;
    } catch {
      return false;
    }
  };

  const ensureAttachWatcher = () => {
    if (typeof window === 'undefined') return;
    if (ensurePrerenderAttached()) return;
    if (attachTimer !== null) return;
    attachTimer = window.setInterval(() => {
      if (ensurePrerenderAttached() && attachTimer !== null) {
        window.clearInterval(attachTimer);
        attachTimer = null;
      }
    }, 200);
  };

  const tickEffects = () => {
    rafId = null;
    if (!runtimeCtx) return;
    const pixiStage = getPixiStage();
    const state = runtimeCtx.getState();
    const shakes = state?.shakes ?? {};
    const anims = state?.anims ?? {};
    const pulses = state?.pulses ?? {};

    const shakeKeys = Object.keys(shakes);
    const pulseKeys = Object.keys(pulses);

    if (!hasActiveRafWork(state)) {
      for (const k of Array.from(shiftedSprites)) resetSpriteRest(k, true, false);
      for (const k of Array.from(scaledSprites)) {
        if (!anims[k]) resetSpriteRest(k, false, true);
      }
      return;
    }

    const now = performance.now();
    const stageHeight = typeof pixiStage?.stageHeight === 'number' ? pixiStage.stageHeight : 720;

    let stateDirty = false;
    const nextShakes: Record<string, IBgiShakeEntry> = { ...shakes };
    let nextAnims: Record<string, IBgiAnimEntry> = { ...anims };
    const nextPulses: Record<string, IBgiPulseEntry> = { ...pulses };
    let needsRender = false;

    // Accumulate sprite offsets (shake + pulse share sprite.position cleanly)
    const spriteDy = new Map<string, number>();
    const spriteDx = new Map<string, number>();
    const spriteScaleMul = new Map<string, number>();

    // 1. Shakes
    for (const key of shakeKeys) {
      const entry = nextShakes[key];
      if (!entry) continue;
      let curAmp = entry.amp;
      if (entry.decayStartAt > 0) {
        const t = Math.min(1, (now - entry.decayStartAt) / Math.max(1, entry.decayMs));
        curAmp = entry.amp * (1 - t);
        if (t >= 1) {
          delete nextShakes[key];
          stateDirty = true;
          if (!nextPulses[key]) resetSpriteRest(key, true, false);
          continue;
        }
      }
      const phase = (now - entry.startedAt) * 0.045;
      const dx = Math.sin(phase * 1.7 + key.length) * curAmp * 0.6 + (Math.random() - 0.5) * curAmp * 0.8;
      const dy = Math.cos(phase * 2.3 + key.length * 2) * curAmp * 0.6 + (Math.random() - 0.5) * curAmp * 0.8;
      spriteDx.set(key, (spriteDx.get(key) ?? 0) + dx);
      spriteDy.set(key, (spriteDy.get(key) ?? 0) + dy);
    }

    // 2. Pulses
    for (const key of pulseKeys) {
      const entry = nextPulses[key];
      if (!entry) continue;
      let ampScaleFactor = 1;
      if (entry.stopping) {
        const t = Math.min(1, (now - entry.fadeStartAt) / Math.max(1, entry.fadeMs));
        ampScaleFactor = 1 - t;
        if (t >= 1) {
          delete nextPulses[key];
          stateDirty = true;
          if (!nextShakes[key]) resetSpriteRest(key, true, !nextAnims[key]);
          continue;
        }
      }
      const wave = Math.sin(((now - entry.startedAt) / Math.max(100, entry.periodMs)) * Math.PI * 2);
      const dy = wave * entry.ampY * ampScaleFactor;
      const mul = 1 + wave * entry.ampScale * ampScaleFactor;
      spriteDy.set(key, (spriteDy.get(key) ?? 0) + dy);
      spriteScaleMul.set(key, (spriteScaleMul.get(key) ?? 1) * mul);
    }

    // 3. Keyframe animations (`sys_30e`)
    const animRes = applyAnims(pixiStage, nextAnims, now, true);
    nextAnims = animRes.nextAnims;
    if (animRes.dirty) stateDirty = true;
    if (animRes.needsRender) needsRender = true;
    for (const [key, scaleVal] of animRes.spriteScaleMul.entries()) {
      const baseMul = spriteScaleMul.get(key) ?? 1;
      spriteScaleMul.set(key, scaleVal * baseMul);
    }

    // Apply accumulated sprite position & scale transforms
    const spriteKeys = new Set<string>([...spriteDx.keys(), ...spriteDy.keys(), ...spriteScaleMul.keys()]);
    for (const key of spriteKeys) {
      if (key === 'stage-main') {
        if (spriteDx.has(key) || spriteDy.has(key)) {
          pixiStage?.mainStageContainer?.position?.set?.(spriteDx.get(key) ?? 0, spriteDy.get(key) ?? 0);
          shiftedSprites.add(key);
          needsRender = true;
        }
        continue;
      }
      const fig = pixiStage?.getStageObjByKey?.(key);
      const sprite = fig?.pixiContainer?.children?.[0];
      if (!sprite || sprite.destroyed) continue;
      if (spriteDx.has(key) || spriteDy.has(key)) {
        sprite.position?.set?.(spriteDx.get(key) ?? 0, stageHeight / 2 + (spriteDy.get(key) ?? 0));
        shiftedSprites.add(key);
        needsRender = true;
      }
      if (spriteScaleMul.has(key)) {
        const s = Math.max(0.05, Math.min(5.0, spriteScaleMul.get(key) ?? 1));
        sprite.scale?.set?.(s, s);
        scaledSprites.add(key);
        needsRender = true;
      }
    }

    // 4. One-shot GIFs & videos (`sys_302` / `sys_301` loop_flag=0 / play_mode=2)
    const onceRes = syncOneshots(true);
    if (onceRes.dirty) stateDirty = true;
    if (onceRes.needsRender) needsRender = true;

    // 5. Looping video figure textures (`sys_301` play_mode=1)
    syncVideos(false);
    for (const entry of activeVideos.values()) {
      const { video, baseTex } = entry;
      if (!video.paused && video.readyState >= 2) {
        const curTime = video.currentTime;
        if (curTime !== entry.lastTime) {
          entry.lastTime = curTime;
          baseTex?.update?.();
          needsRender = true;
        }
      }
    }

    if (stateDirty) {
      runtimeCtx.setState((prev) => ({
        ...prev,
        shakes: nextShakes,
        anims: nextAnims,
        pulses: nextPulses,
        oneshots: onceRes.oneshots,
      }));
    }
    if (needsRender) {
      pixiStage?.requestRender?.();
    }
    const nextStateForRaf: IBgiStageState = {
      ...state,
      shakes: nextShakes,
      anims: nextAnims,
      pulses: nextPulses,
      oneshots: onceRes.oneshots,
    };
    if (hasActiveRafWork(nextStateForRaf)) {
      ensureRaf();
    }
  };

  const ensureRaf = () => {
    if (rafId === null && typeof window !== 'undefined') {
      rafId = window.requestAnimationFrame(tickEffects);
    }
  };

  const maybeCancelRaf = (state: IBgiStageState) => {
    if (rafId !== null && !hasActiveRafWork(state)) {
      if (typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId);
      }
      rafId = null;
    }
  };

  return {
    name: 'bgi-stage',
    version: '1.2.0',
    stateSlice: {
      key: SLICE_KEY,
      initialState: (): IBgiStageState => ({ masks: {}, shakes: {}, anims: {}, pulses: {}, oneshots: {} }),
      serialize: (state) => {
        const s = cloneState(state);
        const now = performance.now();
        for (const k of Object.keys(s.anims)) {
          const a = s.anims[k];
          s.anims[k] = { ...a, elapsedMs: Math.max(0, now - a.startedAt) };
        }
        for (const k of Object.keys(s.pulses)) {
          const p = s.pulses[k];
          s.pulses[k] = { ...p, elapsedMs: Math.max(0, now - p.startedAt) };
        }
        for (const k of Object.keys(s.oneshots)) {
          s.oneshots[k] = { ...s.oneshots[k], done: true };
        }
        return s;
      },
      deserialize: (raw) => {
        const s = cloneState(raw);
        ensureAttachWatcher();
        if (hasActiveRafWork(s)) {
          ensureRaf();
        }
        return s;
      },
    },
    setup(ctx) {
      runtimeCtx = ctx;
      ensureAttachWatcher();
    },
    commands: {
      bgiMask: {
        autoNext: true,
        execute(args, ctx) {
          ensureAttachWatcher();
          const target = String(args.target ?? '').trim();
          const mask = String(args.mask ?? '').trim();
          if (!target) return;

          ctx.setPluginState<IBgiStageState>(SLICE_KEY, (prev) => {
            const nextMasks = { ...(prev?.masks ?? {}) };
            if (target === '*') {
              if (!mask || mask === 'none') {
                return { ...prev, masks: {} };
              }
              return prev;
            }
            if (!mask || mask === 'none') {
              delete nextMasks[target];
            } else {
              nextMasks[target] = mask;
            }
            return { ...prev, masks: nextMasks };
          });

          const pixiStage = getPixiStage();
          if (pixiStage) {
            syncMasks();
            pixiStage.requestRender?.();
          }
        },
      },
      bgiShake: {
        autoNext: true,
        execute(args, ctx) {
          ensureAttachWatcher();
          const target = String(args.target ?? '').trim();
          const amp = Number(args.amp ?? 0);
          const decayMs = Math.max(0, Number(args.decayMs ?? 0));
          if (!target) return;

          if (target === '*') {
            let nextState!: IBgiStageState;
            ctx.setPluginState<IBgiStageState>(SLICE_KEY, (prev) => {
              nextState = { ...prev, shakes: {} };
              return nextState;
            });
            for (const k of Array.from(shiftedSprites)) {
              if (!nextState.pulses[k]) resetSpriteRest(k, true, false);
            }
            maybeCancelRaf(nextState);
            return;
          }

          if (amp > 0) {
            const now = performance.now();
            ctx.setPluginState<IBgiStageState>(SLICE_KEY, (prev) => ({
              ...prev,
              shakes: {
                ...(prev?.shakes ?? {}),
                [target]: { amp, startedAt: now, decayStartAt: 0, decayMs: 0 },
              },
            }));
            ensureRaf();
          } else {
            let nextState!: IBgiStageState;
            ctx.setPluginState<IBgiStageState>(SLICE_KEY, (prev) => {
              const nextShakes = { ...(prev?.shakes ?? {}) };
              const cur = nextShakes[target];
              if (decayMs > 0 && cur) {
                nextShakes[target] = { ...cur, decayStartAt: performance.now(), decayMs };
              } else {
                delete nextShakes[target];
              }
              nextState = { ...prev, shakes: nextShakes };
              return nextState;
            });
            if (decayMs > 0) {
              ensureRaf();
            } else {
              if (!nextState.pulses[target]) resetSpriteRest(target, true, false);
              maybeCancelRaf(nextState);
            }
          }
        },
      },
      bgiAnim: {
        autoNext: true,
        execute(args, ctx) {
          ensureAttachWatcher();
          const target = String(args.target ?? '').trim();
          const framesRaw = String(args.frames ?? '').trim();
          const loop = Boolean(args.loop);
          if (!target) return;

          if (target === '*') {
            let nextState!: IBgiStageState;
            ctx.setPluginState<IBgiStageState>(SLICE_KEY, (prev) => {
              nextState = { ...prev, anims: {} };
              return nextState;
            });
            for (const k of Array.from(scaledSprites)) {
              if (!nextState.pulses[k]) resetSpriteRest(k, false, true);
            }
            maybeCancelRaf(nextState);
            return;
          }

          if (!framesRaw || framesRaw === 'none') {
            let nextState!: IBgiStageState;
            ctx.setPluginState<IBgiStageState>(SLICE_KEY, (prev) => {
              const nextAnims = { ...(prev?.anims ?? {}) };
              delete nextAnims[target];
              nextState = { ...prev, anims: nextAnims };
              return nextState;
            });
            if (!nextState.pulses[target]) resetSpriteRest(target, false, true);
            maybeCancelRaf(nextState);
            return;
          }

          let parsed: IBgiAnimFrame[] = [];
          try {
            const tmp = JSON.parse(framesRaw);
            if (Array.isArray(tmp)) parsed = tmp;
          } catch {
            return;
          }
          if (parsed.length === 0) return;

          const now = performance.now();
          ctx.setPluginState<IBgiStageState>(SLICE_KEY, (prev) => {
            const existing = prev?.anims?.[target];
            if (
              loop &&
              existing &&
              existing.loop &&
              !existing.done &&
              JSON.stringify(existing.frames) === JSON.stringify(parsed)
            ) {
              return prev;
            }
            return {
              ...prev,
              anims: {
                ...(prev?.anims ?? {}),
                [target]: { frames: parsed, loop, startedAt: now },
              },
            };
          });
          ensureRaf();
        },
      },
      bgiPulse: {
        autoNext: true,
        execute(args, ctx) {
          ensureAttachWatcher();
          const target = String(args.target ?? '').trim();
          const periodMs = Number(args.periodMs ?? 0);
          const ampY = Number(args.ampY ?? 0);
          const ampScale = Number(args.ampScale ?? 0);
          const fadeMs = Math.max(0, Number(args.fadeMs ?? 0));
          if (!target) return;

          if (target === '*') {
            let nextState!: IBgiStageState;
            ctx.setPluginState<IBgiStageState>(SLICE_KEY, (prev) => {
              nextState = { ...prev, pulses: {} };
              return nextState;
            });
            for (const k of Array.from(shiftedSprites)) {
              if (!nextState.shakes[k]) resetSpriteRest(k, true, false);
            }
            for (const k of Array.from(scaledSprites)) {
              if (!nextState.anims[k]) resetSpriteRest(k, false, true);
            }
            maybeCancelRaf(nextState);
            return;
          }

          if (periodMs > 0) {
            const now = performance.now();
            ctx.setPluginState<IBgiStageState>(SLICE_KEY, (prev) => ({
              ...prev,
              pulses: {
                ...(prev?.pulses ?? {}),
                [target]: { periodMs, ampY, ampScale, startedAt: now, fadeStartAt: 0, fadeMs: 0, stopping: false },
              },
            }));
            ensureRaf();
          } else {
            let nextState!: IBgiStageState;
            ctx.setPluginState<IBgiStageState>(SLICE_KEY, (prev) => {
              const nextPulses = { ...(prev?.pulses ?? {}) };
              const cur = nextPulses[target];
              if (fadeMs > 0 && cur) {
                nextPulses[target] = { ...cur, fadeStartAt: performance.now(), fadeMs, stopping: true };
              } else {
                delete nextPulses[target];
              }
              nextState = { ...prev, pulses: nextPulses };
              return nextState;
            });
            if (fadeMs > 0) {
              ensureRaf();
            } else {
              if (!nextState.shakes[target]) resetSpriteRest(target, true, false);
              if (!nextState.anims[target]) resetSpriteRest(target, false, true);
              maybeCancelRaf(nextState);
            }
          }
        },
      },
      bgiOnce: {
        autoNext: true,
        execute(args, ctx) {
          ensureAttachWatcher();
          const target = String(args.target ?? '').trim();
          const endImg = String(args.endImg ?? '').trim();
          const durMs = Math.max(0, Number(args.durMs ?? 0));
          if (!target) return;

          if (target === '*') {
            let nextState!: IBgiStageState;
            activeOneshots.clear();
            ctx.setPluginState<IBgiStageState>(SLICE_KEY, (prev) => {
              nextState = { ...prev, oneshots: {} };
              return nextState;
            });
            maybeCancelRaf(nextState);
            return;
          }

          if (!endImg || endImg === 'none') {
            let nextState!: IBgiStageState;
            activeOneshots.delete(target);
            ctx.setPluginState<IBgiStageState>(SLICE_KEY, (prev) => {
              const nextOneshots = { ...(prev?.oneshots ?? {}) };
              delete nextOneshots[target];
              nextState = { ...prev, oneshots: nextOneshots };
              return nextState;
            });
            maybeCancelRaf(nextState);
            return;
          }

          const pixiStage = getPixiStage();
          if (pixiStage) {
            ensureEndTexture(pixiStage, endImg);
          }

          const done = durMs <= 0;
          ctx.setPluginState<IBgiStageState>(SLICE_KEY, (prev) => ({
            ...prev,
            oneshots: {
              ...(prev?.oneshots ?? {}),
              [target]: { endImg, durMs, done },
            },
          }));
          if (!done) {
            activeOneshots.set(target, { startedAt: 0, gifReset: false, endImg, durMs });
            syncOneshots(false);
            ensureRaf();
          } else {
            activeOneshots.delete(target);
            syncOneshots(false);
          }
        },
      },
    },
    dispose() {
      if (attachTimer !== null) {
        if (typeof window !== 'undefined') window.clearInterval(attachTimer);
        attachTimer = null;
      }
      if (rafId !== null) {
        if (typeof window !== 'undefined') window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (attachedApp) {
        try {
          attachedApp.renderer?.runners?.prerender?.remove?.(prerenderHook);
        } catch {
          // Ignore
        }
        attachedApp = null;
      }
      for (const [key, entry] of Array.from(managedMasks.entries())) {
        releaseMaskEntry(key, entry);
      }
      for (const k of Array.from(shiftedSprites)) resetSpriteRest(k, true, false);
      for (const k of Array.from(scaledSprites)) resetSpriteRest(k, false, true);
      loadingMasks.clear();
      activeOneshots.clear();
      loadingOneshots.clear();
      for (const entry of activeVideos.values()) {
        try {
          entry.video.pause();
        } catch {
          // Ignore
        }
      }
      activeVideos.clear();
      runtimeCtx = null;
    },
  };
};

export { bgiStageManifest } from './manifest';
