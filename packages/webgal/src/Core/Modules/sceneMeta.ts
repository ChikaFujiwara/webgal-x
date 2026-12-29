import axios from 'axios';
import { commandType, IScene, ISentence } from '@/Core/controller/scene/sceneInterface';
import type { IFlowchartService, IGalleryService } from '@/Core/plugin/optionalServices';

export interface ISceneSegmentMeta {
  label?: string;
  startSentenceId?: number;
  endSentenceId?: number;
  title?: string;
  summary?: string;
  description?: string;
}

export interface ISceneMetaEntry {
  title?: string;
  summary?: string;
  description?: string;
  segments?: ISceneSegmentMeta[];
}

export interface IResolvedSceneMeta {
  title?: string;
  summary?: string;
}

interface ISceneMetaArrayItem extends ISceneMetaEntry {
  scene?: string;
  sceneName?: string;
}

const TITLE_COMMENT_RE = /^(?:@?title|@?标题)\s*[:：]\s*(.+)$/i;
const SUMMARY_COMMENT_RE = /^(?:@?summary|@?desc|@?description|@?简介|@?概要)\s*[:：]\s*(.+)$/i;
const CHAPTER_COMMENT_RE = /^---\s*Chapter\s*[:：]\s*(.+?)\s*---$/i;
const IGNORED_CHAPTER_NAMES = new Set(['_begin', '_end']);

function normalizeSceneName(sceneName = ''): string {
  try {
    return decodeURI(sceneName)
      .replace(/\\/g, '/')
      .replace(/^\.?\/?game\/scene\//, '')
      .replace(/^\.?\//, '')
      .trim();
  } catch {
    return sceneName
      .replace(/\\/g, '/')
      .replace(/^\.?\/?game\/scene\//, '')
      .replace(/^\.?\//, '')
      .trim();
  }
}

function sceneBasenameStem(normalizedName: string): string {
  const base = normalizedName.split('/').pop() || '';
  return base.replace(/\.txt$/i, '').toLowerCase();
}

function cleanText(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

function normalizeEntry(raw: unknown): ISceneMetaEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const title = cleanText(obj.title);
  const summary = cleanText(obj.summary);
  const description = cleanText(obj.description);
  const segments = Array.isArray(obj.segments)
    ? obj.segments.filter((s): s is ISceneSegmentMeta => Boolean(s && typeof s === 'object'))
    : undefined;
  if (!title && !summary && !description && (!segments || segments.length === 0)) {
    return null;
  }
  return {
    title: title || undefined,
    summary: summary || undefined,
    description: description || undefined,
    segments,
  };
}

function computeHeaderScanEnd(sentenceList: ISentence[], entrySentenceId: number): number {
  if (sentenceList.length === 0) return -1;
  let idx = Math.max(0, Math.min(entrySentenceId, sentenceList.length - 1));
  while (idx < sentenceList.length && sentenceList[idx].command === commandType.comment) {
    idx++;
  }
  return Math.min(idx, sentenceList.length - 1);
}

function extractInlineDirectiveMeta(
  sentenceList: ISentence[],
  entrySentenceId: number,
  endSentenceId: number,
): IResolvedSceneMeta | null {
  if (sentenceList.length === 0) return null;
  const headerScanEnd = computeHeaderScanEnd(sentenceList, entrySentenceId);
  if (headerScanEnd < 0) return null;

  let activeTitle = '';
  let activeSummaryLines: string[] = [];

  const applyRange = (from: number, to: number, stopAfterFirstSection: boolean) => {
    let sawDirective = false;
    for (let i = from; i <= to; i++) {
      const sent = sentenceList[i];
      if (!sent || sent.command !== commandType.comment) continue;
      const line = sent.content.trim();
      if (!line) continue;

      const titleMatch = line.match(TITLE_COMMENT_RE);
      if (titleMatch) {
        if (stopAfterFirstSection && sawDirective) {
          break;
        }
        activeTitle = titleMatch[1].trim();
        activeSummaryLines = [];
        sawDirective = true;
        continue;
      }

      const summaryMatch = line.match(SUMMARY_COMMENT_RE);
      if (summaryMatch) {
        const text = summaryMatch[1].trim().replace(/\\n/g, '\n');
        if (text) {
          activeSummaryLines.push(text);
          sawDirective = true;
        }
      }
    }
  };

  applyRange(0, headerScanEnd, false);

  if (!activeTitle && activeSummaryLines.length === 0) {
    const clampedEnd = Math.min(Math.max(endSentenceId, entrySentenceId), sentenceList.length - 1);
    if (headerScanEnd + 1 <= clampedEnd) {
      applyRange(headerScanEnd + 1, clampedEnd, true);
    }
  }

  const summary = activeSummaryLines.join('\n').trim();
  if (!activeTitle && !summary) return null;
  return {
    title: activeTitle || undefined,
    summary: summary || undefined,
  };
}

function extractChapterCommentTitle(
  sentenceList: ISentence[],
  entrySentenceId: number,
  endSentenceId: number,
): string | undefined {
  if (sentenceList.length === 0) return undefined;
  const headerScanEnd = computeHeaderScanEnd(sentenceList, entrySentenceId);
  if (headerScanEnd < 0) return undefined;

  const parseChapter = (sent: ISentence | undefined): string => {
    if (!sent || sent.command !== commandType.comment) return '';
    const match = sent.content.trim().match(CHAPTER_COMMENT_RE);
    if (!match) return '';
    const name = match[1].trim();
    if (!name || IGNORED_CHAPTER_NAMES.has(name.toLowerCase())) return '';
    return name;
  };

  let lastTitle = '';
  for (let i = 0; i <= headerScanEnd; i++) {
    const ch = parseChapter(sentenceList[i]);
    if (ch) lastTitle = ch;
  }
  if (lastTitle) return lastTitle;

  const clampedEnd = Math.min(Math.max(endSentenceId, entrySentenceId), sentenceList.length - 1);
  for (let i = headerScanEnd + 1; i <= clampedEnd; i++) {
    const ch = parseChapter(sentenceList[i]);
    if (ch) return ch;
  }
  return undefined;
}

export class SceneMetaManager {
  private exactMap = new Map<string, ISceneMetaEntry>();
  private lowerMap = new Map<string, ISceneMetaEntry>();
  private stemMap = new Map<string, ISceneMetaEntry>();

  public constructor(
    private readonly getFlowchartManager: () => IFlowchartService,
    private readonly getGalleryManager: () => IGalleryService,
  ) {}

  public async init(): Promise<void> {
    this.exactMap.clear();
    this.lowerMap.clear();
    this.stemMap.clear();

    try {
      const res = await axios.get('./game/sceneMeta.json');
      const raw = res.data;
      if (!raw || typeof raw !== 'object') return;

      const register = (key: string, entryRaw: unknown) => {
        const norm = normalizeSceneName(key);
        const entry = normalizeEntry(entryRaw);
        if (!norm || !entry) return;
        if (!this.exactMap.has(norm)) this.exactMap.set(norm, entry);
        const low = norm.toLowerCase();
        if (!this.lowerMap.has(low)) this.lowerMap.set(low, entry);
        const stem = sceneBasenameStem(norm);
        if (stem && !this.stemMap.has(stem)) this.stemMap.set(stem, entry);
      };

      const obj = raw as Record<string, unknown>;
      if (Array.isArray(obj.scenes)) {
        for (const item of obj.scenes as ISceneMetaArrayItem[]) {
          const key = cleanText(item?.scene) || cleanText(item?.sceneName);
          if (key) register(key, item);
        }
        return;
      }

      if (obj.scenes && typeof obj.scenes === 'object' && !Array.isArray(obj.scenes)) {
        for (const [k, v] of Object.entries(obj.scenes as Record<string, unknown>)) {
          register(k, v);
        }
        return;
      }

      for (const [k, v] of Object.entries(obj)) {
        register(k, v);
      }
    } catch {
      // sceneMeta.json 为可选配置，缺失或不可解析时静默忽略
    }
  }

  public resolveForScene(
    scene: IScene,
    entrySentenceId = 0,
    endSentenceId = entrySentenceId,
  ): IResolvedSceneMeta | null {
    const candidates: Array<IResolvedSceneMeta | null> = [];

    // 1. sceneMeta.json 配置
    const configured = this.lookupEntry(scene.sceneName) ?? this.lookupEntry(scene.sceneUrl);
    if (configured) {
      candidates.push(this.resolveFromConfigEntry(configured, scene.sentenceList, entrySentenceId, endSentenceId));
    }

    // 2. 脚本内嵌 @title / @summary 注释指令
    candidates.push(extractInlineDirectiveMeta(scene.sentenceList, entrySentenceId, endSentenceId));

    // 3. gallery.json 场景回想配置
    candidates.push(
      this.getGalleryManager().getSceneMeta(scene.sceneName || scene.sceneUrl, entrySentenceId, scene.sentenceList),
    );

    // 4. flowchart.json 节点配置
    candidates.push(
      this.getFlowchartManager().getSceneMeta(scene.sceneName) ?? this.getFlowchartManager().getSceneMeta(scene.sceneUrl),
    );

    // 5. 内嵌章节注释（仅 title）
    const chapterTitle = extractChapterCommentTitle(scene.sentenceList, entrySentenceId, endSentenceId);
    if (chapterTitle) {
      candidates.push({ title: chapterTitle });
    }

    const title = candidates.find((c) => Boolean(c?.title))?.title;
    const summary = candidates.find((c) => Boolean(c?.summary))?.summary;
    if (!title && !summary) return null;
    return { title, summary };
  }

  private lookupEntry(sceneName?: string): ISceneMetaEntry | null {
    const norm = normalizeSceneName(sceneName);
    if (!norm) return null;
    return (
      this.exactMap.get(norm) ??
      this.lowerMap.get(norm.toLowerCase()) ??
      this.stemMap.get(sceneBasenameStem(norm)) ??
      null
    );
  }

  private resolveFromConfigEntry(
    entry: ISceneMetaEntry,
    sentenceList: ISentence[],
    entrySentenceId: number,
    endSentenceId: number,
  ): IResolvedSceneMeta | null {
    let segMatch: ISceneSegmentMeta | null = null;
    if (entry.segments && entry.segments.length > 0) {
      const resolvedStarts = entry.segments.map((seg) => {
        if (seg.label) {
          const targetLabel = seg.label.trim();
          const idx = sentenceList.findIndex((s) => s.command === commandType.label && s.content.trim() === targetLabel);
          if (idx >= 0) return idx;
        }
        if (typeof seg.startSentenceId === 'number' && seg.startSentenceId >= 0) {
          return seg.startSentenceId;
        }
        return seg.label ? -1 : 0;
      });

      const ranges = entry.segments.map((seg, idx) => {
        const start = resolvedStarts[idx];
        let nextValidStart = sentenceList.length;
        for (let j = idx + 1; j < resolvedStarts.length; j++) {
          if (resolvedStarts[j] >= 0) {
            nextValidStart = resolvedStarts[j];
            break;
          }
        }
        const end =
          typeof seg.endSentenceId === 'number' && seg.endSentenceId >= 0
            ? seg.endSentenceId
            : Math.max(start, nextValidStart - 1);
        return { seg, start, end };
      });

      const minEntry = Math.max(0, entrySentenceId);
      const maxEnd = Math.max(minEntry, endSentenceId);

      const containing = ranges.find((r) => r.start >= 0 && minEntry >= r.start && minEntry <= r.end);
      const intersecting =
        containing ?? ranges.find((r) => r.start >= 0 && r.start <= maxEnd && r.end >= minEntry);
      if (intersecting) {
        segMatch = intersecting.seg;
      }
    }

    const title = cleanText(segMatch?.title) || cleanText(entry.title);
    const summary =
      cleanText(segMatch?.summary) ||
      cleanText(segMatch?.description) ||
      cleanText(entry.summary) ||
      cleanText(entry.description);
    if (!title && !summary) return null;
    return {
      title: title || undefined,
      summary: summary || undefined,
    };
  }
}
