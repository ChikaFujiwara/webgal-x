import { fetchOggLoopPoints, OggLoopPoints } from './oggLoopParser';
import { logger } from '@/Core/util/logger';

export interface BgmPlayParams {
  src: string;
  targetVolume: number; // 0..1
  enterMs: number;
  exitMs: number;
  crossfade: boolean;
  loopStart?: number;
  loopEnd?: number;
  paused: boolean;
  isEnterGame: boolean;
}

interface ActiveBgmTrack {
  src: string;
  element: HTMLAudioElement;
  fadeTimer: ReturnType<typeof setInterval> | null;
  loopRafId: number | null;
  loopPoints: OggLoopPoints | null;
  loopFetchStarted: boolean;
  targetVolume: number;
  isFadingOut: boolean;
  disposed: boolean;
  // Optional sample-accurate Web Audio upgrade
  webAudioSource: AudioBufferSourceNode | null;
  webAudioGain: GainNode | null;
  webAudioCtx: AudioContext | null;
  webAudioStartTime: number;
  webAudioStartOffset: number;
  webAudioDuration: number;
  endedHandler: () => void;
  errorHandler: () => void;
  playingHandler: () => void;
}

const MAX_WEBAUDIO_DECODE_BYTES = 20 * 1024 * 1024;
const GESTURE_RETRY_EVENTS = ['pointerdown', 'touchstart', 'click', 'keydown'] as const;
let bgmAudioCtx: AudioContext | null = null;

function sanitizeVolume(volume: number, fallback = 1): number {
  if (!Number.isFinite(volume)) {
    return Math.max(0, Math.min(1, Number.isFinite(fallback) ? fallback : 1));
  }
  return Math.max(0, Math.min(1, volume));
}

function getBgmAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!bgmAudioCtx) {
    try {
      bgmAudioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  return bgmAudioCtx;
}

class BgmController {
  private active: ActiveBgmTrack | null = null;
  private fadingOut = new Set<ActiveBgmTrack>();
  private lastVolume = 1;
  private lastParamsSrc = '';
  private lastPaused = false;
  private generation = 0;
  private hostEl: HTMLElement | null = null;
  private externalMuteReasons = new Set<string>();
  private externalPauseReasons = new Set<string>();
  private gestureRetryBound = false;
  private readonly gestureRetryHandler = () => {
    this.retryPendingPlayback();
  };

  public attachHost(el: HTMLElement | null): void {
    this.hostEl = el;
    const targetParent = el ?? (typeof document !== 'undefined' ? document.body : null);
    if (!targetParent) return;
    if (this.active && !this.active.disposed && this.active.element.parentNode !== targetParent) {
      targetParent.appendChild(this.active.element);
    }
    for (const t of this.fadingOut) {
      if (!t.disposed && t.element.parentNode !== targetParent) {
        targetParent.appendChild(t.element);
      }
    }
  }

  public isExternallyMuted(): boolean {
    return this.externalMuteReasons.size > 0;
  }

  public isPlaying(): boolean {
    if (!this.active || this.active.disposed) return false;
    if (this.active.webAudioSource) return !this.lastPaused && this.externalPauseReasons.size === 0;
    return !this.active.element.paused && !this.active.element.ended;
  }

  public setExternalMute(reason: string, muted: boolean): void {
    if (muted) {
      this.externalMuteReasons.add(reason);
    } else {
      this.externalMuteReasons.delete(reason);
    }
    const isMuted = this.isExternallyMuted();
    if (this.active && !this.active.disposed) {
      this.active.element.muted = isMuted;
      if (this.active.webAudioGain) {
        this.active.webAudioGain.gain.value = isMuted ? 0 : this.active.targetVolume;
      }
    }
    for (const t of this.fadingOut) {
      if (!t.disposed) {
        t.element.muted = isMuted;
        if (t.webAudioGain && isMuted) {
          t.webAudioGain.gain.value = 0;
        }
      }
    }
  }

  public pauseForExternal(reason: string): void {
    this.externalPauseReasons.add(reason);
    this.detachGestureRetry();
    if (this.active && !this.active.disposed) {
      this.pauseTrackPlayback(this.active);
    }
  }

  public resumeFromExternal(reason: string): void {
    this.externalPauseReasons.delete(reason);
    if (this.externalPauseReasons.size === 0 && !this.lastPaused && this.active && !this.active.disposed) {
      if (this.active.element.paused && !this.active.webAudioSource) {
        this.safePlay(this.active);
      }
    }
  }

  public retryPendingPlayback(): void {
    if (!this.active || this.active.disposed || this.lastPaused || this.externalPauseReasons.size > 0) {
      this.detachGestureRetry();
      return;
    }
    if (this.active.webAudioSource || !this.active.element.paused) {
      this.detachGestureRetry();
      return;
    }
    this.safePlay(this.active);
  }

  public apply(params: BgmPlayParams, onFadeOutEmpty?: () => void): void {
    this.lastVolume = sanitizeVolume(params.targetVolume, this.lastVolume);
    const fadeInMs = Number.isFinite(params.enterMs) ? Math.max(0, params.enterMs) : 0;
    const fadeOutMs = Number.isFinite(params.exitMs) ? Math.max(0, params.exitMs) : 0;

    // Do not pre-create an unplayed <audio> element before the user enters the game
    if (!params.isEnterGame) {
      this.detachGestureRetry();
      if (this.active) {
        this.disposeTrack(this.active);
        this.active = null;
      }
      this.lastParamsSrc = '';
      this.lastPaused = false;
      this.generation++;
      return;
    }

    // Stop / fade out requested
    if (!params.src) {
      this.lastParamsSrc = '';
      this.lastPaused = false;
      this.generation++;
      this.detachGestureRetry();
      if (!this.active) {
        return;
      }
      const effectiveExit = fadeOutMs > 0 ? fadeOutMs : fadeInMs;
      if (effectiveExit > 0) {
        this.moveActiveToFadeOut(effectiveExit, onFadeOutEmpty);
      } else {
        this.disposeTrack(this.active);
        this.active = null;
      }
      return;
    }

    const canPlay = !params.paused && this.externalPauseReasons.size === 0;

    // Pause / Resume on same track
    if (this.active && this.active.src === params.src) {
      this.active.targetVolume = this.lastVolume;
      this.active.element.muted = this.isExternallyMuted();
      if (params.paused && !this.lastPaused) {
        this.lastPaused = true;
        this.detachGestureRetry();
        const pauseFade = fadeOutMs > 0 ? fadeOutMs : fadeInMs;
        if (pauseFade > 0) {
          this.fadeTrack(this.active, this.getTrackVolume(this.active), 0, pauseFade, () => {
            if (this.lastPaused && this.active) {
              this.pauseTrackPlayback(this.active);
            }
          });
        } else {
          this.pauseTrackPlayback(this.active);
        }
        return;
      }
      if (!params.paused && this.lastPaused) {
        this.lastPaused = false;
        if (canPlay) {
          this.resumeTrackPlayback(this.active);
          if (fadeInMs > 0) {
            this.setTrackVolume(this.active, 0);
            this.fadeTrack(this.active, 0, this.lastVolume, fadeInMs);
          } else {
            this.setTrackVolume(this.active, this.lastVolume);
          }
        }
        return;
      }
      if (params.loopStart !== undefined) {
        this.configureLoopPoints(this.active, {
          loopStart: params.loopStart,
          ...(params.loopEnd !== undefined ? { loopEnd: params.loopEnd } : {}),
        });
      }
      if (!this.active.fadeTimer && !this.lastPaused) {
        this.setTrackVolume(this.active, this.lastVolume);
      }
      if (canPlay && this.active.element.paused && !this.active.webAudioSource) {
        this.safePlay(this.active);
      }
      return;
    }

    // Track URL changed
    this.detachGestureRetry();
    const isCrossfade = this.active !== null && (params.crossfade || fadeOutMs > 0);
    if (this.active) {
      if (isCrossfade) {
        const outDuration = fadeOutMs > 0 ? fadeOutMs : fadeInMs > 0 ? fadeInMs : 500;
        this.moveActiveToFadeOut(outDuration);
      } else {
        this.disposeTrack(this.active);
        this.active = null;
      }
    }

    this.lastParamsSrc = params.src;
    this.lastPaused = params.paused;
    const myGen = ++this.generation;

    const el = document.createElement('audio');
    el.id = 'currentBgm';
    el.loop = true;
    el.preload = 'auto';
    el.setAttribute('playsinline', '');
    el.autoplay = canPlay;
    el.muted = this.isExternallyMuted();
    el.volume = sanitizeVolume(fadeInMs > 0 ? 0 : this.lastVolume, 1);

    const hasExplicitLoop = params.loopStart !== undefined && params.loopStart >= 0;

    const track: ActiveBgmTrack = {
      src: params.src,
      element: el,
      fadeTimer: null,
      loopRafId: null,
      loopPoints: null,
      loopFetchStarted: hasExplicitLoop,
      targetVolume: this.lastVolume,
      isFadingOut: false,
      disposed: false,
      webAudioSource: null,
      webAudioGain: null,
      webAudioCtx: null,
      webAudioStartTime: 0,
      webAudioStartOffset: 0,
      webAudioDuration: 0,
      endedHandler: () => {
        if (track.disposed || track.webAudioSource) return;
        if (track.loopPoints && track.loopPoints.loopStart >= 0) {
          el.currentTime = track.loopPoints.loopStart;
          if (!this.lastPaused && this.externalPauseReasons.size === 0) {
            this.safePlay(track);
          }
        }
      },
      errorHandler: () => {
        if (track.disposed) return;
        logger.error('BGM audio element error', {
          src: track.src,
          code: el.error?.code,
          message: el.error?.message,
        });
      },
      playingHandler: () => {
        if (track.disposed || myGen !== this.generation) return;
        this.detachGestureRetry();
        if (!track.loopFetchStarted) {
          track.loopFetchStarted = true;
          fetchOggLoopPoints(track.src).then((lp) => {
            if (!lp || track.disposed || myGen !== this.generation) return;
            this.configureLoopPoints(track, lp);
            void this.tryUpgradeToWebAudioLoop(track, lp, myGen);
          });
        }
      },
    };
    el.addEventListener('ended', track.endedHandler);
    el.addEventListener('error', track.errorHandler);
    el.addEventListener('playing', track.playingHandler);
    el.src = params.src;

    const parent = this.hostEl ?? (typeof document !== 'undefined' ? document.body : null);
    if (parent) {
      parent.appendChild(el);
    }
    this.active = track;

    if (canPlay) {
      this.safePlay(track);
      if (fadeInMs > 0 && this.lastVolume > 0) {
        this.fadeTrack(track, 0, this.lastVolume, fadeInMs);
      }
    }

    // Apply explicit loop points immediately if provided (auto Ogg discovery waits for `playing`)
    if (hasExplicitLoop) {
      const lp: OggLoopPoints = {
        loopStart: params.loopStart!,
        ...(params.loopEnd !== undefined ? { loopEnd: params.loopEnd } : {}),
      };
      this.configureLoopPoints(track, lp);
      void this.tryUpgradeToWebAudioLoop(track, lp, myGen);
    }
  }

  public updateVolume(targetVolume: number): void {
    const vol = sanitizeVolume(targetVolume, this.lastVolume);
    this.lastVolume = vol;
    if (!this.active) return;
    this.active.targetVolume = vol;
    if (!this.active.fadeTimer && !this.lastPaused) {
      this.setTrackVolume(this.active, vol);
    }
  }

  public getCurrentSrc(): string {
    return this.lastParamsSrc;
  }

  public stopAll(): void {
    this.generation++;
    this.detachGestureRetry();
    if (this.active) {
      this.disposeTrack(this.active);
      this.active = null;
    }
    for (const t of Array.from(this.fadingOut)) {
      this.disposeTrack(t);
    }
    this.fadingOut.clear();
  }

  private safePlay(track: ActiveBgmTrack): void {
    if (track.disposed) return;
    let playPromise: Promise<void> | undefined;
    try {
      playPromise = track.element.play();
    } catch (err) {
      logger.warn('BGM play() threw synchronously', { src: track.src, err });
      if (track === this.active && !this.lastPaused && this.externalPauseReasons.size === 0) {
        this.attachGestureRetry();
      }
      return;
    }
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise.then(
        () => {
          if (track === this.active) {
            this.detachGestureRetry();
          }
        },
        (err) => {
          if (track.disposed) return;
          logger.warn('BGM play() rejected', { src: track.src, err });
          if (track === this.active && !this.lastPaused && this.externalPauseReasons.size === 0) {
            this.attachGestureRetry();
          }
        },
      );
    }
  }

  private attachGestureRetry(): void {
    if (this.gestureRetryBound || typeof window === 'undefined') return;
    this.gestureRetryBound = true;
    for (const ev of GESTURE_RETRY_EVENTS) {
      window.addEventListener(ev, this.gestureRetryHandler, { capture: true, passive: true });
    }
  }

  private detachGestureRetry(): void {
    if (!this.gestureRetryBound || typeof window === 'undefined') return;
    this.gestureRetryBound = false;
    for (const ev of GESTURE_RETRY_EVENTS) {
      window.removeEventListener(ev, this.gestureRetryHandler, { capture: true });
    }
  }

  private configureLoopPoints(track: ActiveBgmTrack, lp: OggLoopPoints): void {
    if (lp.loopEnd !== undefined && lp.loopEnd <= lp.loopStart) return;
    track.loopPoints = lp;
    track.element.loop = false;
    if (track.loopRafId !== null) {
      cancelAnimationFrame(track.loopRafId);
      track.loopRafId = null;
    }
    if (lp.loopEnd === undefined) {
      return;
    }
    const tick = () => {
      if (track.disposed || track.webAudioSource || !track.loopPoints?.loopEnd) {
        track.loopRafId = null;
        return;
      }
      if (!track.element.paused && track.element.currentTime >= track.loopPoints.loopEnd - 0.025) {
        track.element.currentTime = track.loopPoints.loopStart;
      }
      track.loopRafId = requestAnimationFrame(tick);
    };
    track.loopRafId = requestAnimationFrame(tick);
  }

  private async tryUpgradeToWebAudioLoop(track: ActiveBgmTrack, lp: OggLoopPoints, gen: number): Promise<void> {
    if (track.disposed || gen !== this.generation || this.lastPaused) return;
    const ctx = getBgmAudioContext();
    if (!ctx || ctx.state !== 'running') return;
    try {
      const res = await fetch(track.src);
      if (!res.ok) return;
      const lenHeader = Number(res.headers.get('content-length') ?? 0);
      if (lenHeader > MAX_WEBAUDIO_DECODE_BYTES) return;
      const buf = await res.arrayBuffer();
      if (buf.byteLength > MAX_WEBAUDIO_DECODE_BYTES) return;
      if (track.disposed || gen !== this.generation || this.lastPaused) return;
      const audioBuffer = await ctx.decodeAudioData(buf);
      if (track.disposed || gen !== this.generation || this.lastPaused) return;

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.loop = true;
      source.loopStart = Math.max(0, Math.min(lp.loopStart, audioBuffer.duration));
      if (lp.loopEnd !== undefined && lp.loopEnd > source.loopStart) {
        source.loopEnd = Math.min(lp.loopEnd, audioBuffer.duration);
      } else {
        source.loopEnd = audioBuffer.duration;
      }

      const gain = ctx.createGain();
      gain.gain.value = this.isExternallyMuted() ? 0 : this.getTrackVolume(track);
      source.connect(gain);
      gain.connect(ctx.destination);

      const offset = Math.max(0, Math.min(track.element.currentTime || 0, audioBuffer.duration - 0.01));
      source.start(0, offset);
      track.element.pause();
      if (track.loopRafId !== null) {
        cancelAnimationFrame(track.loopRafId);
        track.loopRafId = null;
      }
      track.webAudioSource = source;
      track.webAudioGain = gain;
      track.webAudioCtx = ctx;
      track.webAudioStartTime = ctx.currentTime;
      track.webAudioStartOffset = offset;
      track.webAudioDuration = audioBuffer.duration;
      logger.debug('Upgraded BGM to sample-accurate Web Audio loop', { src: track.src, lp });
    } catch {
      // HTMLAudioElement loop-point fallback continues seamlessly
    }
  }

  private moveActiveToFadeOut(durationMs: number, onDone?: () => void): void {
    const track = this.active;
    if (!track) return;
    this.active = null;
    if (track.element.id === 'currentBgm') {
      track.element.removeAttribute('id');
    }
    track.isFadingOut = true;
    this.fadingOut.add(track);
    this.fadeTrack(track, this.getTrackVolume(track), 0, durationMs, () => {
      this.fadingOut.delete(track);
      this.disposeTrack(track);
      onDone?.();
    });
  }

  private getTrackVolume(track: ActiveBgmTrack): number {
    if (track.webAudioGain) return sanitizeVolume(track.webAudioGain.gain.value, this.lastVolume);
    return sanitizeVolume(track.element.volume, this.lastVolume);
  }

  private setTrackVolume(track: ActiveBgmTrack, volume: number): void {
    const clamped = sanitizeVolume(volume, this.lastVolume);
    if (track.webAudioGain) {
      track.webAudioGain.gain.value = this.isExternallyMuted() ? 0 : clamped;
    } else {
      track.element.volume = clamped;
    }
  }

  private pauseTrackPlayback(track: ActiveBgmTrack): void {
    if (track.webAudioSource && track.webAudioCtx) {
      const elapsed = Math.max(0, track.webAudioCtx.currentTime - track.webAudioStartTime);
      let curPos = track.webAudioStartOffset + elapsed;
      if (track.loopPoints) {
        const ls = track.loopPoints.loopStart;
        const le = track.loopPoints.loopEnd ?? track.webAudioDuration;
        if (le > ls && curPos >= le) {
          curPos = ls + ((curPos - ls) % (le - ls));
        }
      } else if (track.webAudioDuration > 0) {
        curPos = curPos % track.webAudioDuration;
      }
      try {
        track.element.currentTime = Math.max(0, curPos);
      } catch {
        // ignore seek error
      }
      try {
        track.webAudioSource.stop();
        track.webAudioSource.disconnect();
        track.webAudioGain?.disconnect();
      } catch {
        // ignore
      }
      track.webAudioSource = null;
      track.webAudioGain = null;
      track.webAudioCtx = null;
    }
    track.element.pause();
  }

  private resumeTrackPlayback(track: ActiveBgmTrack): void {
    if (this.externalPauseReasons.size > 0) return;
    this.safePlay(track);
  }

  private fadeTrack(
    track: ActiveBgmTrack,
    fromVol: number,
    toVol: number,
    durationMs: number,
    onDone?: () => void,
  ): void {
    if (track.fadeTimer) {
      clearInterval(track.fadeTimer);
      track.fadeTimer = null;
    }
    const safeFrom = sanitizeVolume(fromVol, this.lastVolume);
    const safeTo = sanitizeVolume(toVol, this.lastVolume);
    if (durationMs <= 0) {
      this.setTrackVolume(track, safeTo);
      onDone?.();
      return;
    }
    const startTime = Date.now();
    track.fadeTimer = setInterval(() => {
      if (track.disposed) {
        if (track.fadeTimer) clearInterval(track.fadeTimer);
        track.fadeTimer = null;
        return;
      }
      const elapsed = Date.now() - startTime;
      const t = Math.max(0, Math.min(1, elapsed / durationMs));
      const dynamicTarget = track.isFadingOut || safeTo === 0 ? 0 : sanitizeVolume(track.targetVolume, this.lastVolume);
      const vol = safeFrom + (dynamicTarget - safeFrom) * t;
      this.setTrackVolume(track, vol);
      if (t >= 1) {
        if (track.fadeTimer) {
          clearInterval(track.fadeTimer);
          track.fadeTimer = null;
        }
        onDone?.();
      }
    }, 16);
  }

  private disposeTrack(track: ActiveBgmTrack): void {
    track.disposed = true;
    if (track.fadeTimer) {
      clearInterval(track.fadeTimer);
      track.fadeTimer = null;
    }
    if (track.loopRafId !== null) {
      cancelAnimationFrame(track.loopRafId);
      track.loopRafId = null;
    }
    if (track.webAudioSource) {
      try {
        track.webAudioSource.stop();
        track.webAudioSource.disconnect();
        track.webAudioGain?.disconnect();
      } catch {
        // ignore
      }
      track.webAudioSource = null;
      track.webAudioGain = null;
      track.webAudioCtx = null;
    }
    try {
      track.element.removeEventListener('ended', track.endedHandler);
      track.element.removeEventListener('error', track.errorHandler);
      track.element.removeEventListener('playing', track.playingHandler);
      if (track.element.id === 'currentBgm') {
        track.element.removeAttribute('id');
      }
      track.element.pause();
      track.element.src = '';
      track.element.remove();
    } catch {
      // ignore
    }
  }
}

export const bgmController = new BgmController();
