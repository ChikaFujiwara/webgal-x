import axios from 'axios';
import cloneDeep from 'lodash/cloneDeep';
import { SceneManager } from '@/Core/Modules/scene';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { commandType, ISentence } from '@/Core/controller/scene/sceneInterface';
import { loadCompiledScene, hasStaticScene } from '@/Core/controller/scene/sceneLoader';
import { WebGAL } from '@/Core/WebGAL';
import { assetSetter, fileType } from '@/Core/util/gameAssetsAccess/assetSetter';
import { resetStage } from '@/Core/controller/stage/resetStage';
import { stopAllPerform } from '@/Core/controller/gamePlay/stopAllPerform';
import { stopAll } from '@/Core/controller/gamePlay/fastSkip';
import { continueSentence } from '@/Core/controller/gamePlay/nextSentence';
import { jumpToLabel } from '@/Core/gameScripts/label/jumpToLabel';
import { whenChecker } from '@/Core/controller/gamePlay/scriptExecutor';
import { generateCurrentStageData } from '@/Core/controller/storage/saveGame';
import { loadGameFromStageData } from '@/Core/controller/storage/loadGame';
import { setEbg } from '@/Core/gameScripts/changeBg/setEbg';
import { playBgm } from '@/Core/controller/stage/playBgm';
import { setStorage } from '@/Core/controller/storage/storageController';
import { ISaveData } from '@/store/userDataInterface';
import { webgalStore } from '@/store/store';
import { setVisibility } from '@/store/GUIReducer';
import { unlockBgmInUserData, unlockCgInUserData } from '@/store/userDataReducer';
import { IGameVar } from '@/Core/Modules/stage/stageInterface';

export interface IGalleryCgGroup {
  id: string;
  title: string;
  images: string[];
}

export interface IGalleryCgCategory {
  id: string;
  name: string;
  sub?: string;
  isEventCg?: boolean;
  groups: IGalleryCgGroup[];
}

export interface IGalleryBgmSection {
  id: string;
  name: string;
  matchPrefix?: string;
  matchRegex?: string;
  tag?: string;
}

export interface IGalleryBgmTrack {
  id: string;
  no: string;
  title: string;
  tag?: string;
  file: string;
}

export interface IGallerySceneReplay {
  id: string;
  title: string;
  subtitle?: string;
  summary?: string;
  thumb?: string;
  scene: string;
  startLabel?: string;
  endLabel?: string;
  endSentenceId?: number;
  unlockScene?: string;
  unlockSentenceId?: number;
  unlockVar?: string;
  initVars?: IGameVar;
}

export interface IGallerySceneCategory {
  id: string;
  name: string;
  sub?: string;
  items: IGallerySceneReplay[];
}

export interface IGalleryData {
  title?: string;
  subtitle?: string;
  bgmSubtitle?: string;
  defaultUnlockedBgm?: string[];
  cgCategories: IGalleryCgCategory[];
  bgmTracks: IGalleryBgmTrack[];
  bgmSections?: IGalleryBgmSection[];
  sceneCategories?: IGallerySceneCategory[];
  sceneReplays?: IGallerySceneReplay[];
  initialUnlocks?: {
    cg?: string[];
    bgm?: string[];
    scenes?: string[];
  };
}

export interface IReplayContext {
  replay: IGallerySceneReplay;
  wasInTitle: boolean;
  savedSnapshot: ISaveData | null;
}

const GALLERY_UPDATED_EVENT = 'webgal-gallery-updated';

function extractStem(url: string, extPattern: string): string {
  if (!url || typeof url !== 'string') return '';
  const clean = url.split('?')[0].split('#')[0];
  const file = clean.split('/').pop() || '';
  const m = file.match(new RegExp(`^([a-z0-9_.-]+)\\.(?:${extPattern})$`, 'i'));
  return m ? m[1].toLowerCase() : '';
}

function decodeBase64Bytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  } catch {
    return null;
  }
}

function parseSceneSentencesText(txt: string): string[] {
  return txt
    .replace(/\r/g, '')
    .split('\n')
    .map((raw) => raw.split(';')[0].trim())
    .filter((s) => s.length > 0);
}

function normalizeSceneName(sceneName = ''): string {
  return decodeURI(sceneName)
    .replace(/\\/g, '/')
    .replace(/^\.?\/?game\/scene\//, '')
    .replace(/^\.?\//, '');
}

function sceneBasenameStem(normalizedName: string): string {
  const base = normalizedName.split('/').pop() || '';
  return base.replace(/\.txt$/i, '').toLowerCase();
}

export class GalleryManager {
  private gameKey = '';
  private data: IGalleryData | null = null;
  private validCgSet = new Set<string>();
  private validCgByStem = new Map<string, string>();
  private validBgmSet = new Set<string>();
  private unlockedCg = new Set<string>();
  private unlockedBgm = new Set<string>();
  private unlockedScenes = new Set<string>();
  private scannedSceneSignatures = new Map<string, string>();
  private replayContext: IReplayContext | null = null;
  public pendingOpenTab: 'cg' | 'bgm' | 'scene' = 'cg';

  public constructor(private readonly sceneManager: SceneManager) {}

  public async init(gameKey: string): Promise<void> {
    this.gameKey = gameKey;
    this.data = null;
    this.validCgSet.clear();
    this.validCgByStem.clear();
    this.validBgmSet.clear();
    this.unlockedCg.clear();
    this.unlockedBgm.clear();
    this.unlockedScenes.clear();
    this.scannedSceneSignatures.clear();

    try {
      const res = await axios.get<IGalleryData>('./game/gallery.json');
      if (!res.data || (!Array.isArray(res.data.cgCategories) && !Array.isArray(res.data.bgmTracks) && !Array.isArray(res.data.sceneCategories) && !Array.isArray(res.data.sceneReplays))) {
        return;
      }
      this.data = this.normalizeData(res.data);
      this.indexAssets(this.data);
      await this.syncFromProgress();
      this.emitUpdated();
    } catch {
      this.data = null;
    }
  }

  public hasGallery(): boolean {
    return this.data !== null;
  }

  public getData(): IGalleryData | null {
    return this.data;
  }

  public getEventName(): string {
    return GALLERY_UPDATED_EVENT;
  }

  public getReplayContext(): IReplayContext | null {
    return this.replayContext;
  }

  public bgUrl(img: string): string {
    if (!img) return '';
    if (img.includes('/') || img.startsWith('http:') || img.startsWith('https:') || img.startsWith('data:')) {
      return img;
    }
    return /\.[a-z0-9]+$/i.test(img) ? `./game/background/${img}` : `./game/background/${img}.webp`;
  }

  public bgmUrl(file: string): string {
    if (!file) return '';
    if (file.includes('/') || file.startsWith('http:') || file.startsWith('https:')) {
      return file;
    }
    return `./game/bgm/${file}`;
  }

  public getSceneCategories(): IGallerySceneCategory[] {
    return this.data?.sceneCategories ?? [];
  }

  public hasSceneReplays(): boolean {
    return this.getSceneCategories().some((cat) => cat.items.length > 0);
  }

  /**
   * 查询指定场景在场景回想配置中的标题与简介，多段回想时按句号所在区间匹配。
   */
  public getSceneMeta(
    sceneName: string,
    sentenceId?: number,
    sentenceList?: ISentence[],
  ): { title?: string; summary?: string } | null {
    const target = normalizeSceneName(sceneName);
    const categories = this.data?.sceneCategories;
    if (!target || !categories || categories.length === 0) return null;

    const allItems = categories.flatMap((cat) => cat.items);
    const exactMatches = allItems.filter((item) => normalizeSceneName(item.scene) === target);
    let matches = exactMatches;
    if (matches.length === 0) {
      const targetStem = sceneBasenameStem(target);
      matches = allItems.filter((item) => {
        const itemNorm = normalizeSceneName(item.scene);
        return Boolean(itemNorm && targetStem && sceneBasenameStem(itemNorm) === targetStem);
      });
    }
    if (matches.length === 0) return null;

    let chosen = matches[0];
    if (matches.length > 1 && typeof sentenceId === 'number' && Array.isArray(sentenceList)) {
      const matchedInRange = matches.find((item) => {
        const startLabel = item.startLabel?.trim();
        let startIdx = 0;
        if (startLabel) {
          const foundStart = sentenceList.findIndex(
            (s) => s.command === commandType.label && s.content.trim() === startLabel,
          );
          if (foundStart >= 0) startIdx = foundStart;
        }
        let endIdx = sentenceList.length;
        const endLabel = item.endLabel?.trim();
        if (endLabel) {
          const foundEnd = sentenceList.findIndex(
            (s, idx) => idx >= startIdx && s.command === commandType.label && s.content.trim() === endLabel,
          );
          if (foundEnd >= 0) endIdx = foundEnd;
        }
        if (typeof item.endSentenceId === 'number' && item.endSentenceId >= 0) {
          endIdx = Math.min(endIdx, item.endSentenceId);
        }
        return sentenceId >= startIdx && sentenceId <= endIdx;
      });
      if (matchedInRange) chosen = matchedInRange;
    }

    const title = chosen.title?.trim() || '';
    const summary = (chosen.summary || chosen.subtitle)?.trim() || '';
    if (!title && !summary) return null;
    return {
      title: title || undefined,
      summary: summary || undefined,
    };
  }

  public isCgUnlocked(imgName: string, previewAll = false): boolean {
    if (previewAll) return true;
    const low = imgName.toLowerCase();
    if (this.unlockedCg.has(low)) return true;
    const stem = low.replace(/\.[a-z0-9]+$/i, '');
    const resolved = this.validCgByStem.get(stem);
    return resolved ? this.unlockedCg.has(resolved) : false;
  }

  public isBgmUnlocked(bgmId: string, previewAll = false): boolean {
    if (previewAll) return true;
    return this.unlockedBgm.has(bgmId.toLowerCase());
  }

  public isSceneUnlocked(replay: IGallerySceneReplay, previewAll = false): boolean {
    if (previewAll) return true;
    if (this.unlockedScenes.has(replay.id)) return true;
    if (replay.unlockVar) {
      try {
        if (whenChecker(replay.unlockVar)) return true;
      } catch {
        // ignore invalid condition
      }
    }
    const targetScene = normalizeSceneName(replay.unlockScene || replay.scene);
    const rh = webgalStore.getState().userData.readHistory;
    const matchedKey = Object.keys(rh).find((k) => normalizeSceneName(k) === targetScene);
    if (!matchedKey) return false;
    if (typeof replay.unlockSentenceId === 'number' && replay.unlockSentenceId >= 0) {
      const bits = decodeBase64Bytes(rh[matchedKey]);
      if (!bits) return false;
      const idx = replay.unlockSentenceId;
      return (idx >> 3) < bits.length && (bits[idx >> 3] & (1 << (idx & 7))) !== 0;
    }
    return Boolean(rh[matchedKey]);
  }

  public recordCgUnlock(url: string): boolean {
    if (!this.data || !url) return false;
    const file = (url.split('?')[0].split('#')[0].split('/').pop() || '').toLowerCase();
    const stem = file.replace(/\.[a-z0-9]+$/i, '');
    const resolved = this.validCgSet.has(file) ? file : this.validCgByStem.get(stem) || '';
    if (!resolved || this.unlockedCg.has(resolved)) return false;

    this.unlockedCg.add(resolved);
    this.syncUnlockToStore();
    this.emitUpdated();
    return true;
  }

  public recordBgmUnlock(url: string): boolean {
    if (!this.data || !url) return false;
    const stem = extractStem(url, 'ogg|mp3|wav|flac|aac|m4a|opus');
    if (!stem) return false;
    if (this.validBgmSet.size > 0 && !this.validBgmSet.has(stem)) return false;
    if (this.unlockedBgm.has(stem)) return false;

    this.unlockedBgm.add(stem);
    this.syncUnlockToStore();
    this.emitUpdated();
    return true;
  }

  public async syncFromProgress(): Promise<void> {
    if (!this.data) return;

    const beforeCg = this.unlockedCg.size;
    const beforeBgm = this.unlockedBgm.size;

    const state = webgalStore.getState();
    const userData = state.userData;
    const appCg = userData.appreciationData?.cg || [];
    const appBgm = userData.appreciationData?.bgm || [];

    for (const item of appCg) {
      const stem = extractStem(item?.url, 'png|jpg|jpeg|webp|gif|bmp');
      const resolved = stem ? this.validCgByStem.get(stem) : undefined;
      if (resolved) this.unlockedCg.add(resolved);
    }
    for (const item of appBgm) {
      const stem = extractStem(item?.url, 'ogg|mp3|wav|flac|aac|m4a|opus');
      if (stem && this.validBgmSet.has(stem)) this.unlockedBgm.add(stem);
    }

    // 标题背景音乐自动视为已解锁
    const titleBgmStem = extractStem(state.GUI.titleBgm, 'ogg|mp3|wav|flac|aac|m4a|opus');
    if (titleBgmStem && this.validBgmSet.has(titleBgmStem)) {
      this.unlockedBgm.add(titleBgmStem);
    }

    const tasks: Array<() => Promise<void>> = [];
    const rh = userData.readHistory || {};
    const hasRuntimeParser = Boolean(WebGAL.pluginHost.getRuntimeParser());
    for (const [rhKey, b64] of Object.entries(rh)) {
      if (typeof b64 !== 'string') continue;
      const isSayMode = rhKey.endsWith('::say');
      const scName = isSayMode ? `${rhKey.slice(0, -5)}.txt` : rhKey;
      if (!isSayMode && !scName.endsWith('.txt')) continue;
      if (!hasStaticScene(scName) && !hasRuntimeParser) continue;
      if (this.scannedSceneSignatures.get(rhKey) === b64) continue;
      this.scannedSceneSignatures.set(rhKey, b64);
      const bits = decodeBase64Bytes(b64);
      if (!bits) continue;
      tasks.push(() =>
        this.scanSceneUnlocks(
          scName,
          (i) => (i >> 3) < bits.length && Boolean(bits[i >> 3] & (1 << (i & 7))),
          isSayMode,
          bits,
        ),
      );
    }

    const slots: Array<ISaveData | null | undefined> = [
      state.saveData.quickSaveData,
      ...(state.saveData.saveData || []),
    ];
    for (const slot of slots) {
      if (!slot || typeof slot !== 'object') continue;
      const st = slot.nowStageState;
      if (st) {
        const bgStem = extractStem(st.bgName, 'png|jpg|jpeg|webp|gif|bmp');
        const resolvedBg = bgStem ? this.validCgByStem.get(bgStem) : undefined;
        if (resolvedBg) this.unlockedCg.add(resolvedBg);
        const bgmUrl = typeof st.bgm === 'object' ? st.bgm?.src : st.bgm;
        const bgmStem = extractStem(bgmUrl || '', 'ogg|mp3|wav|flac|aac|m4a|opus');
        if (bgmStem && this.validBgmSet.has(bgmStem)) this.unlockedBgm.add(bgmStem);
      }

      const sd = slot.sceneData;
      const scName = sd?.sceneName || '';
      const sentId = sd?.currentSentenceId;
      const scStem = sceneBasenameStem(normalizeSceneName(scName));
      if (
        scName.endsWith('.txt') &&
        typeof sentId === 'number' &&
        sentId >= 0 &&
        !rh[scName] &&
        !rh[`${scStem}::say`] &&
        (hasStaticScene(scName) || hasRuntimeParser)
      ) {
        const sigKey = `slot:${scName}:${sentId}`;
        if (!this.scannedSceneSignatures.has(sigKey)) {
          this.scannedSceneSignatures.set(sigKey, '1');
          tasks.push(() => this.scanSceneUnlocks(scName, (i) => i <= sentId, false));
        }
      }
    }

    if (tasks.length > 0) {
      const MAX_CONCURRENCY = 4;
      let cursor = 0;
      const workers = Array.from({ length: Math.min(MAX_CONCURRENCY, tasks.length) }, async () => {
        while (cursor < tasks.length) {
          const job = tasks[cursor++];
          await job();
        }
      });
      await Promise.all(workers);
    }

    if (this.unlockedCg.size !== beforeCg || this.unlockedBgm.size !== beforeBgm) {
      this.syncUnlockToStore();
      this.emitUpdated();
    }
  }

  public async startSceneReplay(replay: IGallerySceneReplay): Promise<void> {
    if (!this.isSceneUnlocked(replay, false) && !replay.scene) return;
    const guiState = webgalStore.getState().GUI;
    const wasInTitle = guiState.showTitle;
    let savedSnapshot: ISaveData | null = null;
    if (!wasInTitle) {
      savedSnapshot = cloneDeep(generateCurrentStageData(-1, false));
    }

    this.replayContext = {
      replay,
      wasInTitle,
      savedSnapshot,
    };
    this.pendingOpenTab = 'scene';

    const dispatch = webgalStore.dispatch;
    dispatch(setVisibility({ component: 'isInReplayMode', visibility: true }));
    dispatch(setVisibility({ component: 'showExtra', visibility: false }));
    dispatch(setVisibility({ component: 'showTitle', visibility: false }));
    dispatch(setVisibility({ component: 'showMenuPanel', visibility: false }));
    dispatch(setVisibility({ component: 'showBacklog', visibility: false }));
    dispatch(setVisibility({ component: 'showTextBox', visibility: true }));

    resetStage(true);
    if (replay.initVars && typeof replay.initVars === 'object') {
      Object.entries(replay.initVars).forEach(([key, value]) => {
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          stageStateManager.setStageVar({ key, value });
        }
      });
    }

    const sceneName = normalizeSceneName(replay.scene);
    const sceneUrl = assetSetter(sceneName, fileType.scene);
    try {
      const { compiled, scene } = await loadCompiledScene(sceneUrl, sceneName);
      this.sceneManager.sceneData.currentScene = scene;
      if (compiled) {
        WebGAL.vm.loadScene(compiled, 0);
      }
      this.sceneManager.settledScenes.add(scene.sceneUrl);
      if (replay.startLabel) {
        jumpToLabel(replay.startLabel);
      }
      continueSentence();
    } catch {
      this.exitSceneReplay();
    }
  }

  public shouldStopReplayBeforeSentence(sceneName: string, sentenceId: number, sentence: ISentence): boolean {
    if (!this.replayContext) return false;
    const { replay } = this.replayContext;
    if (normalizeSceneName(sceneName) !== normalizeSceneName(replay.scene)) {
      return false;
    }
    if (replay.endLabel && sentence.command === commandType.label && sentence.content === replay.endLabel) {
      return true;
    }
    if (typeof replay.endSentenceId === 'number' && sentenceId >= replay.endSentenceId) {
      return true;
    }
    return false;
  }

  public exitSceneReplay(): void {
    const ctx = this.replayContext;
    this.replayContext = null;
    this.pendingOpenTab = 'scene';

    stopAllPerform();
    stopAll();

    const dispatch = webgalStore.dispatch;
    dispatch(setVisibility({ component: 'isInReplayMode', visibility: false }));

    if (!ctx || ctx.wasInTitle || !ctx.savedSnapshot) {
      resetStage(true);
      dispatch(setVisibility({ component: 'showTitle', visibility: true }));
      dispatch(setVisibility({ component: 'showExtra', visibility: true }));
      const guiState = webgalStore.getState().GUI;
      setEbg(guiState.titleBg);
      playBgm(guiState.titleBgm);
      return;
    }

    loadGameFromStageData(ctx.savedSnapshot);
    dispatch(setVisibility({ component: 'showExtra', visibility: true }));
  }

  private normalizeData(raw: IGalleryData): IGalleryData {
    const cgCategories: IGalleryCgCategory[] = Array.isArray(raw.cgCategories) ? raw.cgCategories : [];
    const bgmTracks: IGalleryBgmTrack[] = Array.isArray(raw.bgmTracks) ? raw.bgmTracks : [];
    const sceneCategories: IGallerySceneCategory[] = Array.isArray(raw.sceneCategories)
      ? raw.sceneCategories.map((cat) => ({
          ...cat,
          items: Array.isArray(cat.items) ? cat.items : [],
        }))
      : [];

    if (Array.isArray(raw.sceneReplays) && raw.sceneReplays.length > 0) {
      sceneCategories.push({
        id: 'default_replays',
        name: '剧情回想',
        items: raw.sceneReplays,
      });
    }

    return {
      ...raw,
      cgCategories,
      bgmTracks,
      sceneCategories,
    };
  }

  private indexAssets(data: IGalleryData): void {
    for (const cat of data.cgCategories) {
      for (const grp of cat.groups || []) {
        for (const img of grp.images || []) {
          const low = img.toLowerCase();
          this.validCgSet.add(low);
          const stem = low.replace(/\.[a-z0-9]+$/i, '');
          this.validCgByStem.set(stem, low);
        }
      }
    }

    for (const track of data.bgmTracks) {
      this.validBgmSet.add(track.id.toLowerCase());
    }

    // 吸收默认解锁项（仅存于内存，不写污染 initialUnlocks 到存档库）
    for (const bgmId of data.defaultUnlockedBgm || []) {
      const low = bgmId.toLowerCase();
      if (this.validBgmSet.size === 0 || this.validBgmSet.has(low)) {
        this.unlockedBgm.add(low);
      }
    }
    for (const bgmId of data.initialUnlocks?.bgm || []) {
      const low = bgmId.toLowerCase();
      if (this.validBgmSet.size === 0 || this.validBgmSet.has(low)) {
        this.unlockedBgm.add(low);
      }
    }
    for (const cgName of data.initialUnlocks?.cg || []) {
      const low = cgName.toLowerCase();
      const resolved = this.validCgSet.has(low) ? low : this.validCgByStem.get(low.replace(/\.[a-z0-9]+$/i, ''));
      if (resolved) this.unlockedCg.add(resolved);
    }
    for (const scId of data.initialUnlocks?.scenes || []) {
      this.unlockedScenes.add(scId);
    }
  }

  private async scanSceneUnlocks(
    sceneName: string,
    filterFn: (idx: number) => boolean,
    isSayMode = false,
    bits?: Uint8Array,
  ): Promise<void> {
    if (hasStaticScene(sceneName)) {
      try {
        const { compiled } = await loadCompiledScene(sceneName, sceneName);
        if (!compiled) return;

        let maxReadBit = -1;
        if (bits) {
          for (let byteIdx = bits.length - 1; byteIdx >= 0; byteIdx--) {
            const b = bits[byteIdx];
            if (b !== 0) {
              for (let bit = 7; bit >= 0; bit--) {
                if (b & (1 << bit)) {
                  maxReadBit = (byteIdx << 3) + bit;
                  break;
                }
              }
              break;
            }
          }
        }

        let currentSayOrdinal = -1;
        for (let i = 0; i < compiled.instructions.length; i++) {
          const instr = compiled.instructions[i];
          if (instr.sayOrdinal !== undefined) {
            currentSayOrdinal = instr.sayOrdinal;
          }
          const matched = isSayMode
            ? maxReadBit >= 0 && currentSayOrdinal < maxReadBit
            : filterFn(i) || (maxReadBit >= 0 && i <= maxReadBit);
          if (!matched) continue;

          const content = typeof instr.staticArgs?.content === 'string' ? instr.staticArgs.content : '';
          if (!content || content === 'none') continue;
          if (instr.cmdName === 'changeBg') {
            const fn = (content.split('/').pop() || '').toLowerCase();
            const st = fn.replace(/\.[a-z0-9]+$/i, '');
            const resolved = this.validCgSet.has(fn) ? fn : this.validCgByStem.get(st);
            if (resolved) this.unlockedCg.add(resolved);
          } else if (instr.cmdName === 'bgm') {
            const id = extractStem(content, 'ogg|mp3|wav|flac|aac|m4a|opus');
            if (id && this.validBgmSet.has(id)) this.unlockedBgm.add(id);
          }
        }
      } catch {
        // ignore chunk load errors during background unlock scan
      }
      return;
    }

    // Never issue raw .txt fetches in pure AOT mode
    if (!WebGAL.pluginHost.getRuntimeParser()) {
      return;
    }

    try {
      const res = await fetch(`./game/scene/${sceneName}`);
      if (!res.ok) return;
      const sents = parseSceneSentencesText(await res.text());
      for (let i = 0; i < sents.length; i++) {
        if (!filterFn(i)) continue;
        const s = sents[i];
        const mBg = s.match(/^changeBg:([^\s;]+)/i);
        if (mBg) {
          const fn = (mBg[1].split('/').pop() || '').toLowerCase();
          const st = fn.replace(/\.[a-z0-9]+$/i, '');
          const resolved = this.validCgSet.has(fn) ? fn : this.validCgByStem.get(st);
          if (resolved) this.unlockedCg.add(resolved);
        }
        const mBgm = s.match(/^bgm:([^\s;]+)/i);
        if (mBgm) {
          const id = extractStem(mBgm[1], 'ogg|mp3|wav|flac|aac|m4a|opus');
          if (id && this.validBgmSet.has(id)) this.unlockedBgm.add(id);
        }
      }
    } catch {
      // ignore missing scene fetch
    }
  }

  private syncUnlockToStore(): void {
    if (!this.data) return;
    const dispatch = webgalStore.dispatch;
    for (const cat of this.data.cgCategories) {
      for (const grp of cat.groups || []) {
        (grp.images || []).forEach((img, idx) => {
          const low = img.toLowerCase();
          if (this.unlockedCg.has(low)) {
            dispatch(
              unlockCgInUserData({
                name: grp.title,
                url: this.bgUrl(img),
                series: grp.id,
                order: idx + 1,
              }),
            );
          }
        });
      }
    }
    for (const track of this.data.bgmTracks) {
      if (this.unlockedBgm.has(track.id.toLowerCase())) {
        dispatch(
          unlockBgmInUserData({
            name: `${track.no}. ${track.title}`,
            url: this.bgmUrl(track.file),
            series: 'default',
          }),
        );
      }
    }
    setStorage();
  }

  private emitUpdated(): void {
    window.dispatchEvent(new Event(GALLERY_UPDATED_EVENT));
  }
}
