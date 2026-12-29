import type { WebGALPlugin } from '@webgal/compiler/plugin';
import { FlowchartManager } from '@/Core/Modules/flowchart';
import { createNoopFlowchartService } from '@/Core/plugin/optionalServices';
import { WebGAL } from '@/Core/WebGAL';
import { Flowchart } from '@/UI/Flowchart/Flowchart';

export function flowchartPlugin(): WebGALPlugin {
  return {
    name: '@webgal/plugin-flowchart',
    version: '0.1.0',
    uiSlots: {
      'menu-flowchart': Flowchart,
    },
    setup() {
      WebGAL.flowchartManager = new FlowchartManager(WebGAL.sceneManager);
    },
    async onGameInfoLoaded(gameConfig) {
      await WebGAL.flowchartManager.init(WebGAL.gameKey, gameConfig.Enable_flowchart === true);
    },
    dispose() {
      WebGAL.flowchartManager = createNoopFlowchartService();
    },
  };
}

export { flowchartManifest } from './manifest';
