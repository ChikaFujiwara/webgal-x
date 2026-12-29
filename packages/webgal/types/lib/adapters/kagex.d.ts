import type { WebGALPlugin, WebGALPluginManifest } from '@webgal/compiler/plugin';

export interface IKagexStageOptions {
  stageWidth?: number;
  stageHeight?: number;
  amvCatalogUrl?: string;
}
export declare const kagexStagePlugin: (options?: IKagexStageOptions) => WebGALPlugin<any>;
export declare const kagexStageManifest: WebGALPluginManifest;
