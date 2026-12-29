import type { WebGALPlugin } from '@webgal/compiler/plugin';
import { Live2DCore } from '@/Core/live2DCore';
import { loadLive2dResources } from '@/Core/controller/stage/pixi/assets/live2dAssets';
import { createNoopLive2DService } from '@/Core/plugin/optionalServices';
import { WebGAL } from '@/Core/WebGAL';
import { addLive2dFigureImpl } from './addLive2dFigure';

export function live2dPlugin(): WebGALPlugin {
  return {
    name: '@webgal/plugin-live2d',
    version: '0.1.0',
    setup() {
      const core = new Live2DCore();
      WebGAL.live2d = {
        get isAvailable() {
          return core.isAvailable;
        },
        set isAvailable(v: boolean) {
          core.isAvailable = v;
        },
        get ready() {
          return core.ready;
        },
        get Live2DModel() {
          return core.Live2DModel;
        },
        get SoundManager() {
          return core.SoundManager;
        },
        get Config() {
          return core.Config;
        },
        get legacyExpressionBlendMode() {
          return core.legacyExpressionBlendMode;
        },
        set legacyExpressionBlendMode(v: boolean) {
          core.legacyExpressionBlendMode = v;
        },
        get CubismMemoryReservedSize() {
          return core.CubismMemoryReservedSize;
        },
        set CubismMemoryReservedSize(v: number) {
          core.CubismMemoryReservedSize = v;
        },
        get createCubism2Texture() {
          return core.createCubism2Texture;
        },
        get reserveCoreMemory() {
          return core.reserveCoreMemory;
        },
        addLive2dFigure: addLive2dFigureImpl,
        loadResources: loadLive2dResources,
      };
    },
    onGameInfoLoaded(gameConfig) {
      if (gameConfig.Legacy_Expression_Blend_Mode !== undefined) {
        WebGAL.live2d.legacyExpressionBlendMode = gameConfig.Legacy_Expression_Blend_Mode === true;
      }
      if (typeof gameConfig.Cubism_Memory_Reserved_Size_MB === 'number') {
        WebGAL.live2d.CubismMemoryReservedSize = gameConfig.Cubism_Memory_Reserved_Size_MB;
      }
    },
    dispose() {
      WebGAL.live2d = createNoopLive2DService();
    },
  };
}

export { live2dManifest } from './manifest';
