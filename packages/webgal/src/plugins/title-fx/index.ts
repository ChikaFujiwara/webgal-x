import type { WebGALPlugin } from '@webgal/compiler/plugin';
import { TitleFxManager } from '@/Core/Modules/titleFx';
import { createNoopTitleFxService } from '@/Core/plugin/optionalServices';
import { WebGAL } from '@/Core/WebGAL';
import { TitleFxOverlay } from '@/UI/Title/TitleFxOverlay';

export function titleFxPlugin(): WebGALPlugin {
  return {
    name: '@webgal/plugin-title-fx',
    version: '0.1.0',
    uiSlots: {
      'app-overlay': TitleFxOverlay,
    },
    setup() {
      WebGAL.titleFxManager = new TitleFxManager();
    },
    async onGameInfoLoaded() {
      await WebGAL.titleFxManager.init(WebGAL.gameKey);
    },
    dispose() {
      WebGAL.titleFxManager = createNoopTitleFxService();
    },
  };
}

export { titleFxManifest } from './manifest';
