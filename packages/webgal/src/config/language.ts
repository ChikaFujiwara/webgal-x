/**
 * You can config the languages display in this file.
 * If you want close someone, please add "//" forward that line.
 * If you want to add language, please add the language English abbreviation name into language and languages,
 * also you need to code the name of it show.
 */

import en from '@/translations/en';
import jp from '@/translations/jp';
import zhCn from '@/translations/zh-cn';
import fr from '@/translations/fr';
import de from '@/translations/de';
import zhTw from '@/translations/zh-tw';
import ptBr from '@/translations/pt-br';
import ko from '@/translations/ko';
/*
  Import your translation configs here;
  example:
  import myLang from '@/translations/filename of your config file';
*/

export enum language {
  zhCn,
  en,
  jp,
  fr,
  de,
  zhTw,
  ptBr,
  ko,
}

const languages: Record<string, string> = {
  zhCn: '简体中文',
  en: 'English',
  jp: '日本語',
  fr: 'Français',
  de: 'Deutsch',
  zhTw: '繁體中文',
  ptBr: 'Português do Brasil',
  ko: '한국어',
};

export const i18nTranslationResources: Record<string, { translation: Record<string, any> }> = {
  en: { translation: en },
  zhCn: { translation: zhCn },
  jp: { translation: jp },
  fr: { translation: fr },
  de: { translation: de },
  zhTw: { translation: zhTw },
  ptBr: { translation: ptBr },
  ko: { translation: ko },
};

export const defaultLanguage: language = language.zhCn;

export type StartupLanguageDecision =
  | { action: 'apply'; lang: language; syncStorage: boolean }
  | { action: 'select'; languageKeys: string[] };

/**
 * Normalize legacy underscore codes (`zh_CN`, `pt_BR`), BCP-47 tags (`zh-CN`, `ja-JP`),
 * and internal WebGAL enum keys (`zhCn`, `ptBr`) into a `language` enum value.
 */
export function parseLanguageCode(raw: string): language | undefined {
  const normalized = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!normalized) return undefined;

  switch (normalized) {
    case 'zh':
    case 'zh-cn':
    case 'zh-hans':
    case 'zh-sg':
    case 'zhcn':
      return language.zhCn;
    case 'zh-tw':
    case 'zh-hant':
    case 'zh-hk':
    case 'zh-mo':
    case 'zhtw':
      return language.zhTw;
    case 'en':
    case 'en-us':
    case 'en-gb':
      return language.en;
    case 'ja':
    case 'ja-jp':
    case 'jp':
      return language.jp;
    case 'fr':
    case 'fr-fr':
      return language.fr;
    case 'de':
    case 'de-de':
      return language.de;
    case 'pt':
    case 'pt-br':
    case 'ptbr':
      return language.ptBr;
    case 'ko':
    case 'ko-kr':
      return language.ko;
  }

  if (normalized.startsWith('en-')) return language.en;
  if (normalized.startsWith('ja-')) return language.jp;
  if (normalized.startsWith('fr-')) return language.fr;
  if (normalized.startsWith('de-')) return language.de;
  if (normalized.startsWith('pt-')) return language.ptBr;
  if (normalized.startsWith('ko-')) return language.ko;

  return undefined;
}

/**
 * Decide whether to auto-apply a language or present the LANGUAGE SELECT modal at startup.
 * Priority:
 * 1. User preference stored in `localStorage.lang`
 * 2. Explicit `Default_Language` in `game/config.txt`
 * 3. Externalized script text locales (`externalTextLocales`):
 *    - exactly 1 mapped language -> auto-apply and skip modal
 *    - >1 mapped languages -> show only those selectable languages
 * 4. Fallback to full `languages` list
 */
export function resolveStartupLanguageDecision(options: {
  storedLang: string | null;
  defaultLanguageConfig: string;
  availableTextLocales: readonly string[];
}): StartupLanguageDecision {
  const { storedLang, defaultLanguageConfig, availableTextLocales } = options;

  if (storedLang !== null && storedLang.trim() !== '') {
    const parsedNum = Number(storedLang);
    if (Number.isFinite(parsedNum) && language[parsedNum] !== undefined) {
      return { action: 'apply', lang: parsedNum as language, syncStorage: false };
    }
  }

  const trimmedDefault = defaultLanguageConfig.trim();
  if (trimmedDefault !== '') {
    return {
      action: 'apply',
      lang: parseLanguageCode(trimmedDefault) ?? defaultLanguage,
      syncStorage: true,
    };
  }

  const mappedKeys: string[] = [];
  const mappedLangs: language[] = [];
  const seen = new Set<language>();
  for (const locale of availableTextLocales) {
    const parsed = parseLanguageCode(locale);
    if (parsed === undefined || seen.has(parsed)) continue;
    const key = language[parsed];
    if (key && Object.prototype.hasOwnProperty.call(languages, key)) {
      seen.add(parsed);
      mappedLangs.push(parsed);
      mappedKeys.push(key);
    }
  }

  if (mappedLangs.length === 1) {
    return { action: 'apply', lang: mappedLangs[0], syncStorage: true };
  }
  if (mappedLangs.length > 1) {
    return { action: 'select', languageKeys: mappedKeys };
  }

  return { action: 'select', languageKeys: Object.keys(languages) };
}

export default languages;
