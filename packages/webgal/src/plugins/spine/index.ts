import type { WebGALPlugin } from '@webgal/compiler/plugin';
import { addSpineBgImpl, addSpineFigureImpl, setCustomPixiSpineLoader } from '@/Core/controller/stage/pixi/spine';
import { loadSpineResources } from '@/Core/controller/stage/pixi/assets/spineAssets';
import { createNoopSpineService } from '@/Core/plugin/optionalServices';
import { WebGAL } from '@/Core/WebGAL';

export interface ISpinePluginOptions {
  /** Async loader returning the `pixi-spine` module namespace (e.g. `() => import('pixi-spine')`). */
  readonly loadPixiSpine?: () => Promise<any>;
}

export function spinePlugin(options: ISpinePluginOptions = {}): WebGALPlugin {
  return {
    name: '@webgal/plugin-spine',
    version: '0.1.0',
    setup() {
      if (options.loadPixiSpine) {
        setCustomPixiSpineLoader(options.loadPixiSpine);
      }
      WebGAL.spine = {
        isAvailable: true,
        addSpineFigure: (pixiStage, key, url, presetPosition) =>
          addSpineFigureImpl.call(pixiStage, key, url, presetPosition),
        addSpineBg: (pixiStage, key, url) => addSpineBgImpl.call(pixiStage, key, url),
        loadResources: loadSpineResources,
      };
    },
    dispose() {
      setCustomPixiSpineLoader(null);
      WebGAL.spine = createNoopSpineService();
    },
  };
}

export { spineManifest } from './manifest';
