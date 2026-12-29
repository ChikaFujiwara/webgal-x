import { BacklogManager } from '@/Core/Modules/backlog';
import { ReadHistoryManager } from './Modules/readHistory';
import { SceneManager } from '@/Core/Modules/scene';
import { AnimationManager } from '@/Core/Modules/animations';
import { Gameplay } from './Modules/gamePlay';
import { Events } from '@/Core/Modules/events';
import { WebgalTemplate } from '@/types/template';
import type { IWebGALStyleObj } from '@/types/style';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import type { IGameVar } from '@/Core/Modules/stage/stageInterface';
import { FigureDiffManager } from '@/Core/controller/stage/pixi/figureDiff';
import { FigureMoveManager } from '@/Core/controller/stage/pixi/figureMove';
import { SceneMetaManager } from '@/Core/Modules/sceneMeta';
import { MacroManager } from '@/Core/Modules/macro';
import { TextTableManager } from '@/Core/Modules/textTable';
import { PluginHost } from '@/Core/plugin/pluginHost';
import {
  createNoopFlowchartService,
  createNoopGalleryService,
  createNoopLive2DService,
  createNoopSpineService,
  createNoopSteamService,
  createNoopTipsService,
  createNoopTitleFxService,
  type ICloudSyncService,
  type IFlowchartService,
  type IGalleryService,
  type ILive2DService,
  type ISpineService,
  type ISteamService,
  type ITipsService,
  type ITitleFxService,
} from '@/Core/plugin/optionalServices';
import { WebGALVM } from '@/Core/vm/vm';
import { createStageQuery } from '@/Core/vm/stageQuery';

export class WebgalCore {
  public sceneManager = new SceneManager();
  public backlogManager = new BacklogManager(this.sceneManager);
  public flowchartManager: IFlowchartService = createNoopFlowchartService();
  public galleryManager: IGalleryService = createNoopGalleryService();
  public sceneMetaManager = new SceneMetaManager(
    () => this.flowchartManager,
    () => this.galleryManager,
  );
  public tipsManager: ITipsService = createNoopTipsService();
  public titleFxManager: ITitleFxService = createNoopTitleFxService();
  public live2d: ILive2DService = createNoopLive2DService();
  public spine: ISpineService = createNoopSpineService();
  public cloudSync: ICloudSyncService | null = null;
  public macroManager = new MacroManager();
  public readonly textTableManager = new TextTableManager(
    () => this.vm.currentScene?.sceneId,
    (resolved) => {
      this.stageManager.setStage('showText', resolved.content);
      this.stageManager.setStage('currentDialogSegments', [resolved.content]);
      if (resolved.speaker !== undefined) {
        this.stageManager.setStage('showName', resolved.speaker);
      }
      this.stageManager.commit();
    },
  );
  public readHistoryManager = new ReadHistoryManager(this.sceneManager);
  public animationManager = new AnimationManager();
  public gameplay = new Gameplay();
  public gameName = '';
  public gameKey = '';
  public gameConfig: IGameVar | null = null;
  public events = new Events();
  public stageManager = stageStateManager;
  public readonly figureDiffManager = new FigureDiffManager();
  public readonly figureMoveManager = new FigureMoveManager();
  public steam: ISteamService = createNoopSteamService();
  public template: WebgalTemplate | null = null;
  public styleObjects: Map<string, IWebGALStyleObj> = new Map();
  public readonly pluginHost = new PluginHost();
  public readonly stageQuery = createStageQuery(() => this.stageManager.getCalculationStageState());
  public readonly vm = new WebGALVM();
}
