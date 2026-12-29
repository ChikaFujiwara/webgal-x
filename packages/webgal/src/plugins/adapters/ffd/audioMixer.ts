/**
 * Multi-channel Web Audio API mixer for FFD System 5.010 audio opcodes.
 * Supports: SoundLoad, SoundPlay (Once/Repeat/Auto), SoundSyncPlay, SoundUnsync,
 * SoundVolume/Pan/Frequency timed ramps, SoundStop, SoundClear (wildcard channels),
 * synced with WebGAL's master/BGM/SE volume settings.
 */

import { WebGAL } from '@/Core/WebGAL';
import { matchWildcard } from './types';

interface ChannelState {
  name: string;
  url: string;
  overlap: string; // Auto|Continue|Reload
  volume: number; // 0..1
  pan: number; // -1..1
  frequency: number; // playbackRate (1.0 = normal)
  loop: boolean;
  playing: boolean;
  isBgm: boolean;
  buffer: AudioBuffer | null;
  source: AudioBufferSourceNode | null;
  gainNode: GainNode | null;
  panNode: StereoPannerNode | null;
  startedAt: number;
  loadToken: number;
  syncedGroup?: string;
}

export class FfdAudioMixer {
  private ctx: AudioContext | null = null;
  private bufferCache = new Map<string, AudioBuffer>();
  private channels = new Map<string, ChannelState>();
  private muted = false;
  private onUnlockBgm?: (url: string) => void;

  constructor(onUnlockBgm?: (url: string) => void) {
    this.onUnlockBgm = onUnlockBgm;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return null;
    this.ctx = new AC();
    return this.ctx;
  }

  private getWebGALVolumeFactor(isBgm: boolean): number {
    if (this.muted) return 0;
    try {
      const opt = (WebGAL as any)?.store?.getState?.()?.userData?.optionData;
      if (!opt) return 0.7;
      const main = Number(opt.volumeMain ?? 100) / 100;
      const sub = Number(isBgm ? opt.bgmVolume ?? 70 : opt.seVolume ?? 80) / 100;
      return Math.max(0, Math.min(1, main * sub));
    } catch {
      return 0.7;
    }
  }

  public syncMasterVolumes(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const ch of this.channels.values()) {
      if (ch.gainNode) {
        const eff = ch.volume * this.getWebGALVolumeFactor(ch.isBgm);
        ch.gainNode.gain.setTargetAtTime(eff, now, 0.03);
      }
    }
  }

  public unlockFromGesture(): void {
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  private async fetchBuffer(url: string): Promise<AudioBuffer | null> {
    if (!url) return null;
    const cached = this.bufferCache.get(url);
    if (cached) return cached;
    const ctx = this.ensureContext();
    if (!ctx) return null;
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      const buf = await ctx.decodeAudioData(arr);
      if (this.bufferCache.size > 48) {
        const firstKey = this.bufferCache.keys().next().value;
        if (firstKey && !Array.from(this.channels.values()).some((c) => c.url === firstKey)) {
          this.bufferCache.delete(firstKey);
        }
      }
      this.bufferCache.set(url, buf);
      return buf;
    } catch {
      return null;
    }
  }

  public load(channel: string, url: string, overlap = 'Auto'): void {
    if (!channel || !url) return;
    const existing = this.channels.get(channel);
    const isBgm = channel.toUpperCase().startsWith('BGM') || url.includes('/bgm/');
    if (
      existing &&
      existing.url === url &&
      existing.playing &&
      overlap.toLowerCase() === 'continue'
    ) {
      return;
    }
    this.stopOne(channel);
    const ch: ChannelState = {
      name: channel,
      url,
      overlap,
      volume: 1,
      pan: 0,
      frequency: 1,
      loop: isBgm,
      playing: false,
      isBgm,
      buffer: this.bufferCache.get(url) ?? null,
      source: null,
      gainNode: null,
      panNode: null,
      startedAt: 0,
      loadToken: (existing?.loadToken ?? 0) + 1,
    };
    this.channels.set(channel, ch);
    const token = ch.loadToken;
    this.fetchBuffer(url).then((buf) => {
      const cur = this.channels.get(channel);
      if (!cur || cur.loadToken !== token) return;
      cur.buffer = buf;
      if (cur.playing && !cur.source && buf) {
        this.startSource(cur);
      }
    });
  }

  private startSource(ch: ChannelState): void {
    const ctx = this.ensureContext();
    if (!ctx || !ch.buffer) return;
    if (ch.source) {
      try {
        ch.source.stop();
        ch.source.disconnect();
      } catch {}
      ch.source = null;
    }
    const src = ctx.createBufferSource();
    src.buffer = ch.buffer;
    src.loop = ch.loop;
    src.playbackRate.value = Math.max(0.25, Math.min(4.0, ch.frequency));

    const gain = ctx.createGain();
    gain.gain.value = ch.volume * this.getWebGALVolumeFactor(ch.isBgm);

    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, ch.pan));

    src.connect(pan);
    pan.connect(gain);
    gain.connect(ctx.destination);

    src.onended = () => {
      if (ch.source === src && !ch.loop) {
        ch.playing = false;
        ch.source = null;
      }
    };

    try {
      src.start(0);
    } catch {}
    ch.source = src;
    ch.gainNode = gain;
    ch.panNode = pan;
    ch.startedAt = ctx.currentTime;
    if (ch.isBgm && this.onUnlockBgm) {
      this.onUnlockBgm(ch.url);
    }
  }

  public play(
    targetPattern: string,
    opts: { volume?: number; pan?: number; frequency?: number; flow?: string; overlap?: string } = {},
  ): void {
    for (const ch of this.channels.values()) {
      if (!matchWildcard(targetPattern, ch.name)) continue;
      if (
        opts.overlap?.toLowerCase() === 'continue' &&
        ch.playing &&
        ch.source
      ) {
        continue;
      }
      if (opts.volume != null) ch.volume = Math.max(0, Math.min(1, opts.volume));
      if (opts.pan != null) ch.pan = Math.max(-1, Math.min(1, opts.pan));
      if (opts.frequency != null) ch.frequency = Math.max(0.25, Math.min(4, opts.frequency));
      if (opts.flow) {
        const fl = opts.flow.toLowerCase();
        ch.loop = fl === 'repeat' || (fl === 'auto' && ch.isBgm);
      }
      ch.playing = true;
      if (ch.buffer) {
        this.startSource(ch);
      } else {
        const token = ch.loadToken;
        this.fetchBuffer(ch.url).then((buf) => {
          const cur = this.channels.get(ch.name);
          if (!cur || cur.loadToken !== token) return;
          cur.buffer = buf;
          if (cur.playing && !cur.source && buf) {
            this.startSource(cur);
          }
        });
      }
    }
  }

  public setVolume(targetPattern: string, volume: number, timeMs = 0): void {
    const v = Math.max(0, Math.min(1, volume));
    const ctx = this.ctx;
    for (const ch of this.channels.values()) {
      if (!matchWildcard(targetPattern, ch.name)) continue;
      ch.volume = v;
      if (ctx && ch.gainNode) {
        const eff = v * this.getWebGALVolumeFactor(ch.isBgm);
        const now = ctx.currentTime;
        ch.gainNode.gain.cancelScheduledValues(now);
        if (timeMs > 0) {
          ch.gainNode.gain.setValueAtTime(ch.gainNode.gain.value, now);
          ch.gainNode.gain.linearRampToValueAtTime(eff, now + timeMs / 1000);
        } else {
          ch.gainNode.gain.setValueAtTime(eff, now);
        }
      }
    }
  }

  public setPan(targetPattern: string, pan: number, timeMs = 0): void {
    const p = Math.max(-1, Math.min(1, pan));
    const ctx = this.ctx;
    for (const ch of this.channels.values()) {
      if (!matchWildcard(targetPattern, ch.name)) continue;
      ch.pan = p;
      if (ctx && ch.panNode) {
        const now = ctx.currentTime;
        ch.panNode.pan.cancelScheduledValues(now);
        if (timeMs > 0) {
          ch.panNode.pan.setValueAtTime(ch.panNode.pan.value, now);
          ch.panNode.pan.linearRampToValueAtTime(p, now + timeMs / 1000);
        } else {
          ch.panNode.pan.setValueAtTime(p, now);
        }
      }
    }
  }

  public setFrequency(targetPattern: string, freq: number, timeMs = 0): void {
    const f = Math.max(0.25, Math.min(4, freq));
    const ctx = this.ctx;
    for (const ch of this.channels.values()) {
      if (!matchWildcard(targetPattern, ch.name)) continue;
      ch.frequency = f;
      if (ctx && ch.source) {
        const now = ctx.currentTime;
        ch.source.playbackRate.cancelScheduledValues(now);
        if (timeMs > 0) {
          ch.source.playbackRate.setValueAtTime(ch.source.playbackRate.value, now);
          ch.source.playbackRate.linearRampToValueAtTime(f, now + timeMs / 1000);
        } else {
          ch.source.playbackRate.setValueAtTime(f, now);
        }
      }
    }
  }

  private stopOne(name: string): void {
    const ch = this.channels.get(name);
    if (!ch) return;
    ch.playing = false;
    if (ch.source) {
      try {
        ch.source.stop();
        ch.source.disconnect();
      } catch {}
      ch.source = null;
    }
  }

  public stop(targetPattern: string): void {
    for (const name of Array.from(this.channels.keys())) {
      if (matchWildcard(targetPattern, name)) {
        this.stopOne(name);
      }
    }
  }

  public clear(targetPattern: string): void {
    for (const name of Array.from(this.channels.keys())) {
      if (matchWildcard(targetPattern, name)) {
        this.stopOne(name);
        this.channels.delete(name);
      }
    }
  }

  public serialize(): Array<{
    name: string;
    url: string;
    volume: number;
    pan: number;
    frequency: number;
    loop: boolean;
    playing: boolean;
  }> {
    const out: any[] = [];
    for (const ch of this.channels.values()) {
      if (ch.isBgm && ch.playing) {
        out.push({
          name: ch.name,
          url: ch.url,
          volume: ch.volume,
          pan: ch.pan,
          frequency: ch.frequency,
          loop: ch.loop,
          playing: ch.playing,
        });
      }
    }
    return out;
  }

  public restore(
    saved: Array<{
      name: string;
      url: string;
      volume: number;
      pan: number;
      frequency: number;
      loop: boolean;
      playing: boolean;
    }>,
  ): void {
    this.clear('*');
    for (const s of saved || []) {
      this.load(s.name, s.url, 'Reload');
      if (s.playing) {
        this.play(s.name, {
          volume: s.volume,
          pan: s.pan,
          frequency: s.frequency,
          flow: s.loop ? 'Repeat' : 'Once',
        });
      }
    }
  }

  public dispose(): void {
    this.clear('*');
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
