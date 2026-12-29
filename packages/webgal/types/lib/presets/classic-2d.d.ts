import type { WebGALBuildPreset, WebGALPreset } from '@webgal/compiler/plugin';
import type { WebGALCloudSyncDefaults } from '../../../lib';
export interface Classic2DPresetOptions {
  readonly video?: boolean;
  readonly flowchart?: boolean;
  readonly gallery?: boolean;
  readonly tips?: boolean;
  readonly titleFx?: boolean;
  readonly cloudSync?: boolean | WebGALCloudSyncDefaults;
}
export declare function classic2DPreset(options?: Classic2DPresetOptions): WebGALPreset;
export declare const classic2DPresetManifest: WebGALBuildPreset;
