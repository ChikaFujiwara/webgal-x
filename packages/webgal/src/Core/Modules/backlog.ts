/**
 * Backlog manager using structural-sharing immutable logic snapshots,
 * stable persistence anchors (`checkpointId` / `sayOrdinal`), and plugin state slices.
 * `temp` variables are strictly excluded.
 */
import { IStageState } from '@/Core/Modules/stage/stageInterface';
import { ISaveScene } from '@/store/userDataInterface';
import { SYSTEM_CONFIG } from '@/config';
import { SceneManager } from '@/Core/Modules/scene';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { WebGAL } from '@/Core/WebGAL';

export interface IBacklogItem {
  currentStageState: IStageState;
  saveScene: ISaveScene;
  pluginStates?: Record<string, unknown>;
}

export class BacklogManager {
  public isSaveBacklogNext = false;
  private backlog: Array<IBacklogItem> = [];

  private readonly sceneManager: SceneManager;

  public constructor(sceneManager: SceneManager) {
    this.sceneManager = sceneManager;
  }

  public getBacklog() {
    return this.backlog;
  }

  public makeBacklogEmpty() {
    this.backlog.splice(0, this.backlog.length);
  }

  public insertBacklogItem(item: IBacklogItem) {
    this.backlog.push(item);
  }

  public saveCurrentStateToBacklog() {
    // Structural-sharing snapshot — avoids full cloneDeep per dialog line
    const snapshot = stageStateManager.getLogicSnapshot();
    const sanitizedPerformList = snapshot.PerformList.map((ele) => {
      const hasConcat = ele.script.args.some((a) => a.key === 'concat');
      if (!hasConcat) return ele;
      return {
        ...ele,
        script: {
          ...ele.script,
          content: snapshot.showText,
          args: ele.script.args.map((a) => (a.key === 'concat' ? { ...a, value: false } : a)),
        },
      };
    });
    const stageStateToBacklog: IStageState = {
      ...snapshot,
      PerformList: sanitizedPerformList,
    };

    const anchor = WebGAL.vm.getCurrentAnchor() ?? undefined;
    const pluginStates = WebGAL.pluginHost.serializeSlices();

    const backlogElement: IBacklogItem = {
      currentStageState: stageStateToBacklog,
      saveScene: {
        currentSentenceId: this.sceneManager.sceneData.currentSentenceId,
        sceneStack: this.sceneManager.sceneData.sceneStack.map((entry) => ({
          ...entry,
          ...(entry.locals ? { locals: { ...entry.locals } } : {}),
        })),
        sceneName: this.sceneManager.sceneData.currentScene.sceneName,
        sceneUrl: this.sceneManager.sceneData.currentScene.sceneUrl,
        currentLocals: { ...this.sceneManager.sceneData.currentLocals },
        ...(anchor ? { anchor } : {}),
      },
      ...(Object.keys(pluginStates).length > 0 ? { pluginStates } : {}),
    };
    this.getBacklog().push(backlogElement);

    while (this.getBacklog().length > SYSTEM_CONFIG.backlog_size) {
      this.getBacklog().shift();
    }
  }
}
