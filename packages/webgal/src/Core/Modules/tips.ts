import axios from 'axios';

export interface ITipsData {
  bySentence?: Record<string, string>;
  byText?: Record<string, string>;
  byVoice?: Record<string, string>;
}

const TIPS_UPDATED_EVENT = 'webgal-tips-updated';

function normalizeDialogueText(raw: string): string {
  if (!raw) return '';
  // 还原 WebGAL 增强语法 [文本](样式/注音) 中的纯文本并移除空白，兼容由脚本或原文本建立的索引
  const plain = raw.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\|/g, '');
  return plain.replace(/\s+/g, '');
}

function extractVoiceId(vocalUrl: string): string {
  if (!vocalUrl) return '';
  const clean = vocalUrl.split('?')[0].split('#')[0];
  const file = clean.split('/').pop() || '';
  return file.replace(/\.[a-z0-9]+$/i, '').toLowerCase();
}

function normalizeSceneKey(sceneName: string): string {
  return decodeURI(sceneName || '')
    .replace(/\\/g, '/')
    .replace(/^\.?\/?game\/scene\//, '')
    .replace(/^\.?\//, '');
}

export class TipsManager {
  private data: ITipsData | null = null;
  private normalizedByText = new Map<string, string>();
  private normalizedByVoice = new Map<string, string>();
  private normalizedBySentence = new Map<string, string>();

  public async init(): Promise<void> {
    this.data = null;
    this.normalizedByText.clear();
    this.normalizedByVoice.clear();
    this.normalizedBySentence.clear();

    try {
      const res = await axios.get<ITipsData>('./game/tips.json');
      if (!res.data || typeof res.data !== 'object') return;
      this.data = res.data;

      if (res.data.byText) {
        Object.entries(res.data.byText).forEach(([k, v]) => {
          if (typeof v === 'string' && v) {
            this.normalizedByText.set(k.replace(/\s+/g, ''), v);
            this.normalizedByText.set(normalizeDialogueText(k), v);
          }
        });
      }
      if (res.data.byVoice) {
        Object.entries(res.data.byVoice).forEach(([k, v]) => {
          if (typeof v === 'string' && v) {
            this.normalizedByVoice.set(k.replace(/\.[a-z0-9]+$/i, '').toLowerCase(), v);
          }
        });
      }
      if (res.data.bySentence) {
        Object.entries(res.data.bySentence).forEach(([k, v]) => {
          if (typeof v === 'string' && v) {
            this.normalizedBySentence.set(k, v);
          }
        });
      }
      window.dispatchEvent(new Event(TIPS_UPDATED_EVENT));
    } catch {
      this.data = null;
    }
  }

  public hasTips(): boolean {
    return this.data !== null;
  }

  public getEventName(): string {
    return TIPS_UPDATED_EVENT;
  }

  public getTipForState(sceneName: string, sentenceId: number, showText: string, vocalUrl: string): string {
    if (!this.data) return '';

    const sceneKey = normalizeSceneKey(sceneName);
    if (sceneKey && sentenceId >= 0) {
      const bySent =
        this.normalizedBySentence.get(`${sceneKey}:${sentenceId}`) ||
        this.normalizedBySentence.get(`${sceneName}:${sentenceId}`);
      if (bySent) return bySent;
    }

    if (showText) {
      const rawNoSpace = showText.replace(/\s+/g, '');
      const plainNoSpace = normalizeDialogueText(showText);
      const byTxt = this.normalizedByText.get(rawNoSpace) || this.normalizedByText.get(plainNoSpace);
      if (byTxt) return byTxt;
    }

    if (vocalUrl) {
      const vid = extractVoiceId(vocalUrl);
      if (vid) {
        const byV = this.normalizedByVoice.get(vid);
        if (byV) return byV;
      }
    }

    return '';
  }
}
