import axios from 'axios';
import { whenChecker } from '@/Core/controller/gamePlay/scriptExecutor';
import { webgalStore } from '@/store/store';

export interface ITitleFxLogoItem {
  type?: 'image' | 'video';
  src: string;
  durationMs?: number;
  background?: string;
}

export interface ITitleFxRandomPair {
  name?: string;
  video?: string;
  image?: string;
  durationMs?: number;
  voice?: string;
  playVoiceDuringLogo?: boolean;
}

export interface ITitleFxOpeningItem {
  video: string;
  when?: string;
  label?: string;
}

export type TitleButtonKey = 'start' | 'continue' | 'options' | 'load' | 'extra' | 'exit';

export interface ITitleFxData {
  logos?: ITitleFxLogoItem[];
  randomLogoPairs?: ITitleFxRandomPair[];
  openings?: ITitleFxOpeningItem[];
  firstLaunchScene?: string;
  playLogosEveryTime?: boolean;
  playVoiceDuringLogo?: boolean;
  showReplayOpButton?: boolean;
  replayOpButtonLabel?: string;
  playOpOnlyFirstTime?: boolean;
  greetVoices?: string[];
  hoverVoices?: Partial<Record<TitleButtonKey, string>>;
}

const TITLE_FX_UPDATED_EVENT = 'webgal-title-fx-updated';

function resolveMediaUrl(url: string, folder: 'background' | 'video' | 'vocal'): string {
  if (!url) return '';
  if (url.includes('/') || url.startsWith('http:') || url.startsWith('https:')) {
    return url;
  }
  return `./game/${folder}/${url}`;
}

export class TitleFxManager {
  private data: ITitleFxData | null = null;
  private gameKey = '';
  private titleVoiceAudio: HTMLAudioElement | null = null;
  private hoverVoiceAudio: HTMLAudioElement | null = null;
  private lastHoverKey = '';
  private lastHoverAt = 0;

  public async init(gameKey = ''): Promise<void> {
    this.gameKey = gameKey;
    this.data = null;
    try {
      const res = await axios.get<ITitleFxData>('./game/titleFx.json');
      if (!res.data || typeof res.data !== 'object') return;
      this.data = res.data;
      window.dispatchEvent(new Event(TITLE_FX_UPDATED_EVENT));
    } catch {
      this.data = null;
    }
  }

  public hasTitleFx(): boolean {
    return this.data !== null;
  }

  public getData(): ITitleFxData | null {
    return this.data;
  }

  public getEventName(): string {
    return TITLE_FX_UPDATED_EVENT;
  }

  public hasSeenIntro(): boolean {
    try {
      const key = `wg_title_fx_seen:${this.gameKey || 'default'}`;
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  }

  public markIntroSeen(): void {
    try {
      const key = `wg_title_fx_seen:${this.gameKey || 'default'}`;
      localStorage.setItem(key, '1');
    } catch {
      // ignore storage failure
    }
  }

  public hasSeenFirstLaunchScene(): boolean {
    try {
      const key = `wg_title_fx_first_scene:${this.gameKey || 'default'}`;
      return localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  }

  public markFirstLaunchSceneSeen(): void {
    try {
      const key = `wg_title_fx_first_scene:${this.gameKey || 'default'}`;
      localStorage.setItem(key, '1');
    } catch {
      // ignore storage failure
    }
  }

  public getActiveOpening(): ITitleFxOpeningItem | null {
    const openings = this.data?.openings;
    if (!openings || openings.length === 0) return null;
    for (const op of openings) {
      if (!op.when) return { ...op, video: resolveMediaUrl(op.video, 'video') };
      try {
        if (whenChecker(op.when)) {
          return { ...op, video: resolveMediaUrl(op.video, 'video') };
        }
      } catch {
        // ignore invalid condition
      }
    }
    const first = openings[0];
    return first ? { ...first, video: resolveMediaUrl(first.video, 'video') } : null;
  }

  public pickRandomLogoPair(): ITitleFxRandomPair | null {
    const pairs = this.data?.randomLogoPairs;
    if (!pairs || pairs.length === 0) return null;
    const picked = pairs[Math.floor(Math.random() * pairs.length)];
    return {
      ...picked,
      video: picked.video ? resolveMediaUrl(picked.video, 'video') : undefined,
      image: picked.image ? resolveMediaUrl(picked.image, 'background') : undefined,
      voice: picked.voice ? resolveMediaUrl(picked.voice, 'vocal') : undefined,
    };
  }

  public getLogos(): ITitleFxLogoItem[] {
    return (this.data?.logos || []).map((item) => ({
      ...item,
      src: resolveMediaUrl(item.src, item.type === 'video' ? 'video' : 'background'),
    }));
  }

  public getEffectiveVocalVolume(): number {
    const opt = webgalStore.getState().userData.optionData;
    const vol = (opt.volumeMain * 0.01) * (opt.vocalVolume * 0.01);
    return Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : 0.8));
  }

  public getEffectiveBgmVolume(): number {
    const opt = webgalStore.getState().userData.optionData;
    const vol = (opt.volumeMain * 0.01) * (opt.bgmVolume * 0.01);
    return Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : 0.5));
  }

  public playGreetVoice(overrideVoice?: string): void {
    const voices = this.data?.greetVoices || [];
    const target = overrideVoice || (voices.length > 0 ? voices[Math.floor(Math.random() * voices.length)] : '');
    if (!target) return;
    const url = resolveMediaUrl(target, 'vocal');
    try {
      if (this.titleVoiceAudio) {
        this.titleVoiceAudio.pause();
      }
      this.titleVoiceAudio = new Audio(url);
      this.titleVoiceAudio.volume = this.getEffectiveVocalVolume();
      this.titleVoiceAudio.play().catch(() => {});
    } catch {
      // ignore audio error
    }
  }

  public playHoverVoice(buttonKey: TitleButtonKey): void {
    const rawVoice = this.data?.hoverVoices?.[buttonKey];
    if (!rawVoice) return;
    const now = Date.now();
    if (buttonKey === this.lastHoverKey && now - this.lastHoverAt < 260) return;
    this.lastHoverKey = buttonKey;
    this.lastHoverAt = now;
    const url = resolveMediaUrl(rawVoice, 'vocal');
    try {
      if (!this.hoverVoiceAudio) {
        this.hoverVoiceAudio = new Audio();
      }
      this.hoverVoiceAudio.pause();
      this.hoverVoiceAudio.src = url;
      this.hoverVoiceAudio.currentTime = 0;
      this.hoverVoiceAudio.volume = this.getEffectiveVocalVolume();
      this.hoverVoiceAudio.play().catch(() => {});
    } catch {
      // ignore audio error
    }
  }
}
