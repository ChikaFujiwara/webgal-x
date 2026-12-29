import { webgalStore } from '@/store/store';
import { setVisibility } from '@/store/GUIReducer';
import { stopAllPerform } from '@/Core/controller/gamePlay/stopAllPerform';
import { stopAuto } from '@/Core/controller/gamePlay/autoPlay';
import { stopFast } from '@/Core/controller/gamePlay/fastSkip';
import { setEbg } from '@/Core/gameScripts/changeBg/setEbg';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { fastSaveGame } from '../storage/fastSaveLoad';
import { WebGAL } from '@/Core/WebGAL';

export const backToTitle = () => {
  const guiState = webgalStore.getState().GUI;
  if (guiState.isInReplayMode) {
    WebGAL.galleryManager.exitSceneReplay();
    return;
  }
  if (guiState.showTitle) return;
  WebGAL.sceneManager.clearPendingInlineLinkReturn();
  WebGAL.sceneManager.setActiveReturnDialog(null);
  fastSaveGame();
  const dispatch = webgalStore.dispatch;
  stopAllPerform();
  stopAuto();
  stopFast();
  // 清除语音
  stageStateManager.setStageAndCommit('playVocal', '');
  // 重新打开标题界面
  dispatch(setVisibility({ component: 'showTitle', visibility: true }));
  /**
   * 重设为标题背景
   */
  setEbg(webgalStore.getState().GUI.titleBg);
};
