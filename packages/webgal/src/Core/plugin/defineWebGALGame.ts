import type { WebGALPlugin, WebGALPreset } from '@webgal/compiler/plugin';

export interface WebGALCloudSyncDefaults {
  readonly endpoint?: string;
  readonly token?: string;
}

export interface WebGALGameConfig {
  readonly entryScene?: string;
  readonly presets?: readonly WebGALPreset[];
  readonly plugins?: readonly WebGALPlugin<any>[];
  readonly cloudSync?: WebGALCloudSyncDefaults;
  readonly textLocale?: string;
}

export function defineWebGALGame(config: WebGALGameConfig): WebGALGameConfig {
  return config;
}
