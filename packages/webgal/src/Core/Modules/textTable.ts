/**
 * Externalized dialogue & choice text table manager (`locale/<locale>/<sceneId>.json`).
 * Supports:
 * - Zero-parser lightweight `{var}` template interpolation via `IEvalContext.str(...)`
 * - Hot-patchable disk text tables without recompiling script IR
 * - Runtime locale switching with live refresh of the active dialogue line
 */
import type { IEvalContext, ISceneTextTable } from '@webgal/compiler/ir';
import { logger } from '@/Core/util/logger';

export interface ITextTableConfigureOptions {
  readonly locales?: readonly string[];
  readonly defaultLocale?: string;
  readonly baseUrl?: string;
  readonly initialLocale?: string;
}

interface IActiveSayContext {
  sceneId: string;
  textId: string;
  evalCtx: IEvalContext;
  fallbackContent: string;
  fallbackSpeaker?: string;
}

const UI_LANG_TO_LOCALE_CANDIDATES: Record<string, string[]> = {
  zhCn: ['zh-CN', 'zh', 'zhCn', 'zh-Hans'],
  zhTw: ['zh-TW', 'zhTw', 'zh-Hant', 'zh-HK'],
  en: ['en', 'en-US', 'en-GB'],
  jp: ['ja-JP', 'ja', 'jp'],
  ko: ['ko', 'ko-KR'],
  fr: ['fr', 'fr-FR'],
  de: ['de', 'de-DE'],
  ptBr: ['pt-BR', 'pt', 'ptBr'],
};

const TEMPLATE_VAR_RE = /(?<!\\)\{([A-Za-z_$][\w$.]*)\}/g;

export class TextTableManager {
  private availableLocales: string[] = [];
  private defaultLocale = '';
  private activeLocale = '';
  private baseUrl = './locale';
  private cache = new Map<string, ISceneTextTable>();
  private activeSayContext: IActiveSayContext | null = null;
  private listeners = new Set<(locale: string) => void>();

  public constructor(
    private readonly getCurrentSceneId: () => string | undefined = () => undefined,
    private readonly onRefreshActiveSay?: (resolved: { content: string; speaker?: string }) => void,
  ) {}

  public configure(options: ITextTableConfigureOptions = {}): void {
    const locales = options.locales ? [...options.locales] : [];
    this.availableLocales = locales;
    this.defaultLocale = options.defaultLocale || locales[0] || '';
    if (options.baseUrl) {
      this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    }
    if (options.initialLocale) {
      this.activeLocale = options.initialLocale;
    } else if (!this.activeLocale || (locales.length > 0 && !locales.includes(this.activeLocale))) {
      this.activeLocale = this.defaultLocale;
    }
    this.cache.clear();
  }

  public getAvailableLocales(): readonly string[] {
    return this.availableLocales;
  }

  public getDefaultLocale(): string {
    return this.defaultLocale;
  }

  public getActiveLocale(): string {
    return this.activeLocale;
  }

  public isEnabled(): boolean {
    return this.availableLocales.length > 0 || this.cache.size > 0;
  }

  public subscribe(listener: (locale: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public setTextTable(locale: string, sceneId: string, table: ISceneTextTable): void {
    this.cache.set(this.cacheKey(locale, sceneId), table);
  }

  public clearCache(): void {
    this.cache.clear();
  }

  public clearActiveSayContext(): void {
    this.activeSayContext = null;
  }

  public recordActiveSayContext(ctx: IActiveSayContext): void {
    this.activeSayContext = ctx;
  }

  public interpolateTemplate(template: string, evalCtx: IEvalContext): string {
    if (!template) return '';
    if (!template.includes('{') && !template.includes('\\')) return template;
    const replaced = template.replace(TEMPLATE_VAR_RE, (_match, exprPath: string) => {
      return evalCtx.str(exprPath);
    });
    return replaced.replace(/\\\{/g, '{').replace(/\\\}/g, '}');
  }

  public async ensureSceneTextLoaded(sceneId: string, locale?: string): Promise<ISceneTextTable | null> {
    if (!this.isEnabled()) return null;
    const targetLocale = locale ?? (this.activeLocale || this.defaultLocale);
    if (!targetLocale) return null;

    const key = this.cacheKey(targetLocale, sceneId);
    const existing = this.cache.get(key);
    if (existing) return existing;

    const loaded = await this.fetchTable(targetLocale, sceneId);
    if (loaded) {
      this.cache.set(key, loaded);
      return loaded;
    }

    if (this.defaultLocale && this.defaultLocale !== targetLocale) {
      const fallbackKey = this.cacheKey(this.defaultLocale, sceneId);
      const cachedFallback = this.cache.get(fallbackKey);
      if (cachedFallback) return cachedFallback;
      const fallbackLoaded = await this.fetchTable(this.defaultLocale, sceneId);
      if (fallbackLoaded) {
        this.cache.set(fallbackKey, fallbackLoaded);
        return fallbackLoaded;
      }
    }

    return null;
  }

  public resolveSayText(
    sceneId: string,
    textId: string,
    evalCtx: IEvalContext,
    fallbackContent: string,
    fallbackSpeaker?: string,
  ): { content: string; speaker?: string } {
    const entry = this.lookupEntry(sceneId, textId);
    const rawContent = entry ? entry.text : fallbackContent;
    const rawSpeaker = entry?.speaker !== undefined ? entry.speaker : fallbackSpeaker;
    return {
      content: this.interpolateTemplate(rawContent, evalCtx),
      ...(rawSpeaker !== undefined ? { speaker: this.interpolateTemplate(rawSpeaker, evalCtx) } : {}),
    };
  }

  public resolveChoiceText(
    sceneId: string,
    textId: string,
    evalCtx: IEvalContext,
    fallbackLabel: string,
    fallbackLockedText?: string,
  ): { label: string; lockedText?: string } {
    const entry = this.lookupEntry(sceneId, textId);
    const rawLabel = entry ? entry.text : fallbackLabel;
    const rawLocked = entry?.lockedText !== undefined ? entry.lockedText : fallbackLockedText;
    return {
      label: this.interpolateTemplate(rawLabel, evalCtx),
      ...(rawLocked !== undefined ? { lockedText: this.interpolateTemplate(rawLocked, evalCtx) } : {}),
    };
  }

  public async setLocale(locale: string): Promise<void> {
    if (!locale) return;
    this.activeLocale = locale;

    const currentSceneId = this.getCurrentSceneId();
    if (currentSceneId) {
      await this.ensureSceneTextLoaded(currentSceneId, locale);
    }

    if (
      this.activeSayContext &&
      (!currentSceneId || this.activeSayContext.sceneId === currentSceneId)
    ) {
      const ctx = this.activeSayContext;
      await this.ensureSceneTextLoaded(ctx.sceneId, locale);
      const resolved = this.resolveSayText(
        ctx.sceneId,
        ctx.textId,
        ctx.evalCtx,
        ctx.fallbackContent,
        ctx.fallbackSpeaker,
      );
      const formatted = resolved.content.replace(/ {2,}/g, (match) => '\u00a0'.repeat(match.length));
      this.onRefreshActiveSay?.({ content: formatted, speaker: resolved.speaker });
    }

    for (const listener of this.listeners) {
      listener(locale);
    }
  }

  public async setLocaleForUiLanguage(uiLangCode: string): Promise<void> {
    if (this.availableLocales.length === 0) return;
    const candidates = UI_LANG_TO_LOCALE_CANDIDATES[uiLangCode] ?? [uiLangCode];
    const lowerMap = new Map(this.availableLocales.map((l) => [l.toLowerCase(), l]));
    for (const cand of candidates) {
      const matched = lowerMap.get(cand.toLowerCase());
      if (matched) {
        await this.setLocale(matched);
        return;
      }
    }
  }

  private lookupEntry(sceneId: string, textId: string) {
    const active = this.activeLocale ? this.cache.get(this.cacheKey(this.activeLocale, sceneId)) : undefined;
    if (active && Object.prototype.hasOwnProperty.call(active.entries, textId)) {
      return active.entries[textId];
    }
    if (this.defaultLocale && this.defaultLocale !== this.activeLocale) {
      const fallback = this.cache.get(this.cacheKey(this.defaultLocale, sceneId));
      if (fallback && Object.prototype.hasOwnProperty.call(fallback.entries, textId)) {
        return fallback.entries[textId];
      }
    }
    return undefined;
  }

  private async fetchTable(locale: string, sceneId: string): Promise<ISceneTextTable | null> {
    if (typeof fetch !== 'function') return null;
    const encodedScene = sceneId.split('/').map(encodeURIComponent).join('/');
    const url = `${this.baseUrl}/${encodeURIComponent(locale)}/${encodedScene}.json`;
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) return null;
      const data = (await res.json()) as ISceneTextTable;
      if (!data || typeof data !== 'object' || !data.entries) return null;
      return data;
    } catch (err) {
      logger.warn(`[TextTable] Failed to fetch '${url}'`, err);
      return null;
    }
  }

  private cacheKey(locale: string, sceneId: string): string {
    return `${locale}::${sceneId}`;
  }
}
