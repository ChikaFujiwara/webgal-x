import SceneParserPkg, { ADD_NEXT_ARG_LIST, SCRIPT_CONFIG } from 'webgal-parser';
import type { ICompiledGameConfig, ICompiledGameConfigItem } from '../ir/types.js';

const SceneParser: typeof SceneParserPkg =
  typeof SceneParserPkg === 'function' ? SceneParserPkg : (SceneParserPkg as unknown as { default: typeof SceneParserPkg }).default;

const configParserInstance = new SceneParser(
  undefined,
  (name) => name,
  ADD_NEXT_ARG_LIST,
  SCRIPT_CONFIG,
);

/**
 * Compile `game/config.txt` into a typed JSON structure for `virtual:webgal-manifest`.
 */
export function compileGameConfig(rawConfig: string): ICompiledGameConfig {
  const parsed = configParserInstance.parseConfig(rawConfig);
  const items: ICompiledGameConfigItem[] = parsed.map((e) => ({
    command: e.command,
    args: e.args.slice(),
    options: e.options.map((o) => ({ key: o.key, value: o.value })),
  }));

  const map: Record<string, string | number | boolean> = {};
  for (const item of items) {
    if (item.args.length === 0) continue;
    if (item.args.length > 1) {
      map[item.command] = item.args.join('|');
    } else {
      const raw = item.args[0].trim();
      let val: string | number | boolean = raw;
      if (/^(true|false)$/.test(raw)) {
        val = raw === 'true';
      } else if (/^[0-9]+\.?[0-9]+$/.test(raw)) {
        val = Number(raw);
      }
      map[item.command] = val;
    }
  }

  return { items, map };
}
