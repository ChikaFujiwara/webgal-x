import type { WebGALPlugin, WebGALPluginManifest } from '@webgal/compiler/plugin';

export interface IRealLiveStageOptions {
  toneCurvesUrl?: string;
  ganAnimsUrl?: string;
}
export declare const realliveStagePlugin: (options?: IRealLiveStageOptions) => WebGALPlugin<any>;
export declare const realliveStageManifest: WebGALPluginManifest;
