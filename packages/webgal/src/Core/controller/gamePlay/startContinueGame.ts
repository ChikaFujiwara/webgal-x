import { assetSetter, fileType } from '../../util/gameAssetsAccess/assetSetter';
import { loadCompiledScene } from '../scene/sceneLoader';
import { resetStage } from '@/Core/controller/stage/resetStage';
import { webgalStore } from '@/store/store';
import { setVisibility } from '@/store/GUIReducer';
import { continueSentence } from '@/Core/controller/gamePlay/nextSentence';
import { setEbg } from '@/Core/gameScripts/changeBg/setEbg';
import { restorePerform } from '@/Core/controller/storage/jumpFromBacklog';

import { hasFastSaveRecord, loadFastSaveGame } from '@/Core/controller/storage/fastSaveLoad';
import { WebGAL } from '@/Core/WebGAL';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';

/**
 * 启动指定剧本场景
 */
export const startScene = (sceneName: string) => {
  resetStage(true);
  if (!webgalStore.getState().GUI.isEnterGame) {
    webgalStore.dispatch(setVisibility({ component: 'isEnterGame', visibility: true }));
  }

  const sceneUrl: string = assetSetter(sceneName, fileType.scene);
  void WebGAL.vm.transitionToWaitingIO(async (isLatest) => {
    const { compiled, scene } = await loadCompiledScene(sceneUrl, sceneName);
    if (!isLatest()) return;
    WebGAL.sceneManager.sceneData.currentScene = scene;
    if (compiled) {
      WebGAL.vm.loadScene(compiled, 0);
    }
    WebGAL.sceneManager.settledScenes.add(scene.sceneUrl);
    WebGAL.flowchartManager.waitForCurrentSceneDialog();
  }).then(({ applied }) => {
    if (applied) {
      continueSentence();
    }
  });
  webgalStore.dispatch(setVisibility({ component: 'showTitle', visibility: false }));
};

/**
 * 从头开始游戏
 */
export const startGame = () => {
  startScene('start.txt');
};

export async function continueGame() {
  /**
   * 重设模糊背景
   */
  setEbg(stageStateManager.getViewStageState().bgName);
  if (await hasFastSaveRecord()) {
    if (!webgalStore.getState().GUI.isEnterGame) {
      webgalStore.dispatch(setVisibility({ component: 'isEnterGame', visibility: true }));
    }
    webgalStore.dispatch(setVisibility({ component: 'showTitle', visibility: false }));
    // 恢复记录
    await loadFastSaveGame();
  }
}
