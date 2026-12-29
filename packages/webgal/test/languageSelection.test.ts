import { describe, expect, it } from 'vitest';
import languages, {
  defaultLanguage,
  language,
  parseLanguageCode,
  resolveStartupLanguageDecision,
} from '@/config/language';

describe('parseLanguageCode', () => {
  it('parses legacy underscore, BCP-47, and internal enum language codes', () => {
    expect(parseLanguageCode('zh_CN')).toBe(language.zhCn);
    expect(parseLanguageCode('zh-CN')).toBe(language.zhCn);
    expect(parseLanguageCode('zh-Hans')).toBe(language.zhCn);
    expect(parseLanguageCode('zhCn')).toBe(language.zhCn);
    expect(parseLanguageCode('zh_TW')).toBe(language.zhTw);
    expect(parseLanguageCode('zh-TW')).toBe(language.zhTw);
    expect(parseLanguageCode('ja')).toBe(language.jp);
    expect(parseLanguageCode('jp')).toBe(language.jp);
    expect(parseLanguageCode('ja-JP')).toBe(language.jp);
    expect(parseLanguageCode('en')).toBe(language.en);
    expect(parseLanguageCode('en-US')).toBe(language.en);
    expect(parseLanguageCode('pt_BR')).toBe(language.ptBr);
    expect(parseLanguageCode('pt-BR')).toBe(language.ptBr);
    expect(parseLanguageCode('ko-KR')).toBe(language.ko);
    expect(parseLanguageCode('fr-FR')).toBe(language.fr);
    expect(parseLanguageCode('de-DE')).toBe(language.de);
  });

  it('returns undefined for invalid or empty strings', () => {
    expect(parseLanguageCode('')).toBeUndefined();
    expect(parseLanguageCode('   ')).toBeUndefined();
    expect(parseLanguageCode('xx-YY')).toBeUndefined();
    expect(parseLanguageCode('klingon')).toBeUndefined();
  });
});

describe('resolveStartupLanguageDecision', () => {
  it('prefers stored localStorage lang over config and text locales', () => {
    expect(
      resolveStartupLanguageDecision({
        storedLang: String(language.jp),
        defaultLanguageConfig: 'zh_CN',
        availableTextLocales: ['en', 'zh-CN'],
      }),
    ).toEqual({ action: 'apply', lang: language.jp, syncStorage: false });
  });

  it('skips selection when Default_Language is configured', () => {
    expect(
      resolveStartupLanguageDecision({
        storedLang: null,
        defaultLanguageConfig: 'zh-CN',
        availableTextLocales: ['zh-CN', 'ja-JP'],
      }),
    ).toEqual({ action: 'apply', lang: language.zhCn, syncStorage: true });

    expect(
      resolveStartupLanguageDecision({
        storedLang: '',
        defaultLanguageConfig: 'unknown_lang',
        availableTextLocales: [],
      }),
    ).toEqual({ action: 'apply', lang: defaultLanguage, syncStorage: true });
  });

  it('auto-applies and skips selection when only one externalTextLocale is mapped', () => {
    expect(
      resolveStartupLanguageDecision({
        storedLang: null,
        defaultLanguageConfig: '',
        availableTextLocales: ['zh-CN'],
      }),
    ).toEqual({ action: 'apply', lang: language.zhCn, syncStorage: true });

    expect(
      resolveStartupLanguageDecision({
        storedLang: null,
        defaultLanguageConfig: '',
        availableTextLocales: ['zh_CN', 'zh-Hans'],
      }),
    ).toEqual({ action: 'apply', lang: language.zhCn, syncStorage: true });
  });

  it('filters selectable languages when multiple externalTextLocales are mapped', () => {
    expect(
      resolveStartupLanguageDecision({
        storedLang: null,
        defaultLanguageConfig: '',
        availableTextLocales: ['zh-CN', 'ja-JP', 'en-US', 'unknown-locale', 'zh-Hans'],
      }),
    ).toEqual({ action: 'select', languageKeys: ['zhCn', 'jp', 'en'] });
  });

  it('falls back to all languages when neither Default_Language nor mapped locales exist', () => {
    expect(
      resolveStartupLanguageDecision({
        storedLang: null,
        defaultLanguageConfig: '',
        availableTextLocales: [],
      }),
    ).toEqual({ action: 'select', languageKeys: Object.keys(languages) });
  });
});
