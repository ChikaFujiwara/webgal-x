import type { WebGALPlugin, WebGALPluginManifest } from '@webgal/compiler/plugin';

export interface IFfdStageOptions {
  assetsMapUrl?: string;
  classesMapUrl?: string;
}
export declare const ffdStagePlugin: (options?: IFfdStageOptions) => WebGALPlugin<any>;
export declare const ffdStageManifest: WebGALPluginManifest;
