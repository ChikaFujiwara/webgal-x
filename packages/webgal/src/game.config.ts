import { defineWebGALGame } from '@/Core/plugin/defineWebGALGame';
import { fullPreset } from '@/presets/full';

/**
 * Game assembly entry (pure static AOT mode by default — zero runtime parser dependency).
 * Swap `fullPreset()` for `classic2DPreset()` or `minimalPreset()` + explicit plugins
 * to shrink your bundle.
 * To enable optional runtime parsing (e.g. editor live snippet preview), import and add
 * `runtimeParserPlugin()` from `@webgal/plugin-runtime-parser`.
 */
export default defineWebGALGame({
  entryScene: 'start.txt',
  presets: [fullPreset()],
  plugins: [],
});
