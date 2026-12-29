import type { WebGALPlugin, WebGALPluginManifest } from '@webgal/compiler/plugin';

export interface ILiveMakerStageOptions {
  stageWidth?: number;
  stageHeight?: number;
  lcmAnimsUrl?: string;
  glossaryUrl?: string;
}
export declare const lmStagePlugin: (options?: ILiveMakerStageOptions) => WebGALPlugin<any>;
export declare const livemakerStagePlugin: (options?: ILiveMakerStageOptions) => WebGALPlugin<any>;
export declare const lmStageManifest: WebGALPluginManifest;
