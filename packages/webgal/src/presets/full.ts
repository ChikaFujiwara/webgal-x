import { defineWebGALPreset, type WebGALPlugin, type WebGALPreset } from '@webgal/compiler/plugin';
import { classic2DPreset, type Classic2DPresetOptions } from './classic2d';
import { live2dPlugin } from '../plugins/live2d';
import { steamPlugin } from '../plugins/steam';
import { spinePlugin, type ISpinePluginOptions } from '../plugins/spine';

export interface FullPresetOptions extends Classic2DPresetOptions {
  readonly live2d?: boolean;
  readonly steam?: boolean;
  readonly spine?: boolean | ISpinePluginOptions;
}

/**
 * Full compatibility preset matching legacy monolithic WebGAL capabilities.
 */
export function fullPreset(options: FullPresetOptions = {}): WebGALPreset {
  const plugins: WebGALPlugin<any>[] = [];
  if (options.live2d !== false) plugins.push(live2dPlugin());
  if (options.steam !== false) plugins.push(steamPlugin());
  if (options.spine) {
    plugins.push(spinePlugin(typeof options.spine === 'object' ? options.spine : undefined));
  }
  return defineWebGALPreset({
    name: '@webgal/preset-full',
    version: '0.1.0',
    presets: [classic2DPreset(options)],
    plugins,
  });
}

export { fullPresetManifest } from './manifests';
