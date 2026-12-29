import type { WebGALPlugin, WebGALPluginManifest } from '@webgal/compiler/plugin';

export interface IOrgBridgeOptions {
  stageWidth?: number;
  stageHeight?: number;
  defaultPrompt?: string;
  hoverPromptPrefix?: string;
}
export declare const orgBridgePlugin: (options?: IOrgBridgeOptions) => WebGALPlugin;
export declare const orgBridgeManifest: WebGALPluginManifest;
