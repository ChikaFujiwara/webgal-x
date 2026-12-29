import type { WebGALPlugin, WebGALPluginManifest } from '@webgal/compiler/plugin';

export interface IBgiStageOptions {}
export declare const bgiStagePlugin: (options?: IBgiStageOptions) => WebGALPlugin<any>;
export declare const bgiStageManifest: WebGALPluginManifest;
