import { logger } from '@/Core/util/logger';

interface ActiveSeChannel {
  channelKey: string;
  element: HTMLAudioElement;
  baseVolume: number; // 0..1 from script -volume
  lastMasterScale: number; // mainVol * seVol scale (0..1)
  pan: number;
  fadeTimer: ReturnType<typeof setInterval> | null;
  sourceNode: MediaElementAudioSourceNode | null;
  pannerNode: StereoPannerNode | null;
  cleanup: () => void;
}

let sharedAudioCtx: AudioContext | null = null;

function getSharedAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

class SoundEffectManager {
  private channels = new Map<string, ActiveSeChannel>();
  private currentMasterScale = 1;

  public register(
    channelKey: string,
    element: HTMLAudioElement,
    options: { baseVolume: number; masterScale: number; enterMs: number; pan: number; onDisposed?: () => void },
  ): void {
    this.stopImmediate(channelKey);
    this.currentMasterScale = options.masterScale;

    let sourceNode: MediaElementAudioSourceNode | null = null;
    let pannerNode: StereoPannerNode | null = null;
    if (options.pan !== 0) {
      try {
        const ctx = getSharedAudioContext();
        if (ctx && typeof ctx.createStereoPanner === 'function') {
          sourceNode = ctx.createMediaElementSource(element);
          pannerNode = ctx.createStereoPanner();
          pannerNode.pan.value = Math.max(-1, Math.min(1, options.pan));
          sourceNode.connect(pannerNode);
          pannerNode.connect(ctx.destination);
        }
      } catch (e) {
        logger.debug('StereoPanner unavailable for SE, falling back to plain audio element', e);
        sourceNode = null;
        pannerNode = null;
      }
    }

    const targetVol = Math.max(0, Math.min(1, options.baseVolume * options.masterScale));
    element.volume = options.enterMs > 0 ? 0 : targetVol;

    const channel: ActiveSeChannel = {
      channelKey,
      element,
      baseVolume: options.baseVolume,
      lastMasterScale: options.masterScale,
      pan: options.pan,
      fadeTimer: null,
      sourceNode,
      pannerNode,
      cleanup: () => options.onDisposed?.(),
    };
    this.channels.set(channelKey, channel);

    if (options.enterMs > 0 && targetVol > 0) {
      this.startFade(channel, 0, targetVol, options.enterMs);
    }
  }

  public hasChannel(channelKey: string): boolean {
    return this.channels.has(channelKey);
  }

  public updateVolumes(mainVol: number, seVolPercent: number): void {
    const scale = Math.max(0, Math.min(1, mainVol * 0.01 * seVolPercent * 0.01));
    this.currentMasterScale = scale;
    for (const ch of this.channels.values()) {
      ch.lastMasterScale = scale;
      if (!ch.fadeTimer) {
        ch.element.volume = Math.max(0, Math.min(1, ch.baseVolume * scale));
      }
    }
  }

  public fadeOutAndStop(channelKey: string, exitMs: number, onComplete?: () => void): boolean {
    const ch = this.channels.get(channelKey);
    if (!ch) return false;
    if (exitMs <= 0) {
      this.stopImmediate(channelKey);
      onComplete?.();
      return true;
    }
    const fromVol = ch.element.volume;
    this.startFade(ch, fromVol, 0, exitMs, () => {
      this.stopImmediate(channelKey);
      onComplete?.();
    });
    return true;
  }

  public stopImmediate(channelKey: string): void {
    const ch = this.channels.get(channelKey);
    if (!ch) return;
    this.channels.delete(channelKey);
    if (ch.fadeTimer) {
      clearInterval(ch.fadeTimer);
      ch.fadeTimer = null;
    }
    try {
      ch.element.onended = null;
      ch.element.pause();
      ch.element.remove();
    } catch {
      // ignore DOM cleanup errors
    }
    try {
      ch.sourceNode?.disconnect();
      ch.pannerNode?.disconnect();
    } catch {
      // ignore audio node disconnect errors
    }
    ch.cleanup();
  }

  public getCurrentMasterScale(): number {
    return this.currentMasterScale;
  }

  private startFade(
    ch: ActiveSeChannel,
    fromVol: number,
    toVol: number,
    durationMs: number,
    onDone?: () => void,
  ): void {
    if (ch.fadeTimer) {
      clearInterval(ch.fadeTimer);
      ch.fadeTimer = null;
    }
    const startTime = Date.now();
    ch.fadeTimer = setInterval(() => {
      const elapsed = Date.now() - startTime;
      const t = Math.max(0, Math.min(1, elapsed / durationMs));
      const dynamicTarget = toVol > 0 ? Math.max(0, Math.min(1, ch.baseVolume * ch.lastMasterScale)) : 0;
      const vol = fromVol + (dynamicTarget - fromVol) * t;
      ch.element.volume = Math.max(0, Math.min(1, vol));
      if (t >= 1) {
        if (ch.fadeTimer) {
          clearInterval(ch.fadeTimer);
          ch.fadeTimer = null;
        }
        onDone?.();
      }
    }, 16);
  }
}

export const soundEffectManager = new SoundEffectManager();
