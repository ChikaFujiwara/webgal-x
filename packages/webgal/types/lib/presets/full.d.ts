import type { WebGALBuildPreset, WebGALPreset } from '@webgal/compiler/plugin';
import type { Classic2DPresetOptions } from './classic-2d';
import type { ISpinePluginOptions } from '../plugins/spine';
export interface FullPresetOptions extends Classic2DPresetOptions {
  readonly live2d?: boolean;
  readonly steam?: boolean;
  readonly spine?: boolean | ISpinePluginOptions;
}
export declare function fullPreset(options?: FullPresetOptions): WebGALPreset;
export declare const fullPresetManifest: WebGALBuildPreset;
