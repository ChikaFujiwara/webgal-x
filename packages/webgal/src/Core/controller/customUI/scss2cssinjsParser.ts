import type { IWebGALStyleObj } from '@/types/style';

/**
 * Lightweight browser CSS-to-CSS-in-JS parser (removes runtime dependency on webgal-parser).
 */
export function scss2cssinjsParser(scssString: string): IWebGALStyleObj {
  const result: Record<string, string> = {};
  let specialRules = '';
  let matches: RegExpExecArray | null;

  const classRegex = /\.([^{\s]+)\s*{((?:[^{}]*|{[^}]*})*)}/g;
  const specialRegex = /(@[^{]+{\s*(?:[^{}]*{[^}]*}[^{}]*)+\s*})/g;

  while ((matches = classRegex.exec(scssString)) !== null) {
    const key = matches[1];
    const value = matches[2].trim().replace(/\s*;\s*/g, ';\n');
    result[key] = value;
  }

  while ((matches = specialRegex.exec(scssString)) !== null) {
    specialRules += matches[1].trim() + '\n';
  }

  return {
    classNameStyles: result,
    others: specialRules.trim(),
  };
}
