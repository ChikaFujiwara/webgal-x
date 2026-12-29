import { ISaveData } from '@/store/userDataInterface';
import { logger } from '../../util/logger';
import { sceneFetcher } from '../scene/sceneFetcher';
import { loadCompiledScene, resolveScenePcForRestore } from '../scene/sceneLoader';
import { sceneParser } from '../../parser/sceneParser';
import { isMacroSceneUrl } from '@/Core/Modules/macro';
import { webgalStore } from '@/store/store';
import { setVisibility } from '@/store/GUIReducer';
import { restorePerform } from './jumpFromBacklog';
import { stopAllPerform } from '@/Core/controller/gamePlay/stopAllPerform';
import cloneDeep from 'lodash/cloneDeep';
import { setEbg } from '@/Core/gameScripts/changeBg/setEbg';
import { WebGAL } from '@/Core/WebGAL';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';

/**
 * 读取游戏存档
 */
export const loadGame = (index: number) => {
  const userDataState = webgalStore.getState().saveData;
  const loadFile: ISaveData = userDataState.saveData[index];
  logger.debug('读取的存档数据', loadFile);
  void loadGameFromStageData(loadFile);
};

/**
 * Converged async load via `VM.transitionToWaitingIO`:
 * Refuses external inputs & `restorePerform` until the scene finishes loading,
 * and discards stale concurrent load results via `ioToken`.
 */
export async function loadGameFromStageData(stageData: ISaveData): Promise<boolean> {
  if (!stageData) {
    logger.info('暂无存档');
    return false;
  }
  const loadFile = stageData;
  WebGAL.sceneManager.clearPendingInlineLinkReturn();
  WebGAL.sceneManager.setActiveReturnDialog(null);

  const { applied } = await WebGAL.vm.transitionToWaitingIO(async (isLatest) => {
    let loadedCompiled = null;
    let loadedScene = null;

    if (isMacroSceneUrl(loadFile.sceneData.sceneUrl)) {
      loadedScene = await WebGAL.macroManager.resolveMacroScene(
        loadFile.sceneData.sceneUrl,
        sceneFetcher,
        sceneParser,
      );
    } else {
      const res = await loadCompiledScene(loadFile.sceneData.sceneUrl, loadFile.sceneData.sceneName);
      loadedCompiled = res.compiled;
      loadedScene = res.scene;
    }

    if (!isLatest()) {
      return;
    }

    if (loadedScene) {
      WebGAL.sceneManager.sceneData.currentScene = loadedScene;
      WebGAL.sceneManager.settledScenes.add(loadedScene.sceneUrl);
    }

    const restoredPc = resolveScenePcForRestore(
      loadedCompiled,
      loadFile.sceneData.anchor,
      loadFile.sceneData.currentSentenceId,
    );
    WebGAL.sceneManager.sceneData.currentSentenceId = restoredPc;
    WebGAL.sceneManager.sceneData.sceneStack = cloneDeep(loadFile.sceneData.sceneStack);
    WebGAL.sceneManager.sceneData.currentLocals = cloneDeep(loadFile.sceneData.currentLocals ?? {});

    // Clear non-persistent temp vars & restore plugin state slices (missing slices fall back to initialState)
    WebGAL.vm.clearTempVars();
    WebGAL.pluginHost.deserializeSlices(loadFile.pluginStates);

    if (loadedCompiled) {
      WebGAL.vm.loadScene(loadedCompiled, restoredPc);
    }

    // 强制停止所有演出
    stopAllPerform();

    // 恢复 backlog
    const newBacklog = loadFile.backlog;
    WebGAL.backlogManager.getBacklog().splice(0, WebGAL.backlogManager.getBacklog().length);
    for (const e of newBacklog) {
      WebGAL.backlogManager.getBacklog().push(e);
    }

    // 恢复舞台状态
    const newStageState = cloneDeep(loadFile.nowStageState);
    newStageState.isRead = true;
    stageStateManager.replaceCalculationStageState(newStageState);

    // 场景就绪后再同步恢复演出，彻底消除异步竞态
    restorePerform(true);

    const dispatch = webgalStore.dispatch;
    dispatch(setVisibility({ component: 'isEnterGame', visibility: true }));
    dispatch(setVisibility({ component: 'showTitle', visibility: false }));
    dispatch(setVisibility({ component: 'showMenuPanel', visibility: false }));
    setEbg(newStageState.bgName, 0);
  });

  return applied;
}
