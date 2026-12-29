import type { WebGALPlugin, WebGALPluginManifest } from '@webgal/compiler/plugin';
export interface ISpinePluginOptions {
  readonly loadPixiSpine?: () => Promise<any>;
}
export declare function spinePlugin(options?: ISpinePluginOptions): WebGALPlugin;
export declare const spineManifest: WebGALPluginManifest;
