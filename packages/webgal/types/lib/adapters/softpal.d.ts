import type { WebGALPlugin, WebGALPluginManifest } from '@webgal/compiler/plugin';

export interface ISoftpalStageOptions {
  stageWidth?: number;
  stageHeight?: number;
  aniCatalogUrl?: string;
  tipsCatalogUrl?: string;
}
export declare const softpalStagePlugin: (options?: ISoftpalStageOptions) => WebGALPlugin<any>;
export declare const softpalStageManifest: WebGALPluginManifest;
