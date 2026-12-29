import type { WebGALPlugin } from '@webgal/compiler/plugin';
import { TipsManager } from '@/Core/Modules/tips';
import { createNoopTipsService } from '@/Core/plugin/optionalServices';
import { WebGAL } from '@/Core/WebGAL';
import { TipsOverlay } from '@/UI/TipsOverlay/TipsOverlay';

export function tipsPlugin(): WebGALPlugin {
  return {
    name: '@webgal/plugin-tips',
    version: '0.1.0',
    uiSlots: {
      'app-overlay': TipsOverlay,
    },
    setup() {
      WebGAL.tipsManager = new TipsManager();
    },
    async onGameInfoLoaded() {
      await WebGAL.tipsManager.init();
    },
    dispose() {
      WebGAL.tipsManager = createNoopTipsService();
    },
  };
}

export { tipsManifest } from './manifest';
