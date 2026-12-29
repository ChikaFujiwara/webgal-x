import type { WebGALPlugin } from '@webgal/compiler/plugin';
import { GalleryManager } from '@/Core/Modules/gallery';
import { createNoopGalleryService } from '@/Core/plugin/optionalServices';
import { WebGAL } from '@/Core/WebGAL';
import { ExtraGallery } from '@/UI/Extra/ExtraGallery';

export function galleryPlugin(): WebGALPlugin {
  return {
    name: '@webgal/plugin-gallery',
    version: '0.1.0',
    uiSlots: {
      'extra-gallery': ExtraGallery,
    },
    setup() {
      WebGAL.galleryManager = new GalleryManager(WebGAL.sceneManager);
    },
    async onGameInfoLoaded() {
      await WebGAL.galleryManager.init(WebGAL.gameKey);
    },
    dispose() {
      WebGAL.galleryManager = createNoopGalleryService();
    },
  };
}

export { galleryManifest } from './manifest';
