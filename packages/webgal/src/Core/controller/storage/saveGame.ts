import { logger } from '../../util/logger';
import { ISaveData } from '@/store/userDataInterface';
import { dumpToStorageFast } from './storageController';
import { webgalStore } from '@/store/store';
import { setUserData } from '@/store/userDataReducer';
import cloneDeep from 'lodash/cloneDeep';

import { WebGAL } from '@/Core/WebGAL';
import { saveActions } from '@/store/savesReducer';
import { dumpSavesToStorage } from '@/Core/controller/storage/savesController';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';

/**
 * 保存游戏
 * @param index 游戏的档位
 */
export const saveGame = (index: number) => {
  if (WebGAL.vm.state === 'WAITING_IO' || WebGAL.sceneManager.lockSceneWrite) {
    // 场景写入期间状态是撕裂的：场景栈已变更，但当前场景与语句ID尚未切换
    logger.warn('场景切换中，忽略本次存档');
    return;
  }
  const saveData: ISaveData = generateCurrentStageData(index);
  webgalStore.dispatch(saveActions.saveGame({ index, saveData }));
  dumpSavesToStorage(index, index);
};

/**
 * 生成现在游戏的数据快照
 * @param index 游戏的档位
 */
export function generateCurrentStageData(index: number, isSavePreviewImage = true) {
  const stageState = stageStateManager.getCalculationStageState();
  const saveBacklog = cloneDeep(WebGAL.backlogManager.getBacklog());

  /**
   * 生成缩略图
   */

  let urlToSave = '';
  if (isSavePreviewImage) {
    const canvas = document.getElementById('pixiCanvas') as HTMLCanvasElement | null;
    const canvas2 = document.createElement('canvas');
    const context = canvas2.getContext('2d');
    const thumbW = 480;
    const thumbH = 270;
    canvas2.width = thumbW;
    canvas2.height = thumbH;
    if (context && canvas && canvas.width > 0 && canvas.height > 0) {
      context.fillStyle = '#000';
      context.fillRect(0, 0, thumbW, thumbH);
      const backdrop = document.getElementById('wgStageBackdropCur') as HTMLCanvasElement | null;
      if (
        backdrop &&
        backdrop.width > 0 &&
        backdrop.height > 0 &&
        WebGAL.gameplay.pixiStage?.pillarboxMode === 'blur'
      ) {
        const bScale = Math.max(thumbW / backdrop.width, thumbH / backdrop.height);
        const bw = backdrop.width * bScale;
        const bh = backdrop.height * bScale;
        context.drawImage(backdrop, (thumbW - bw) / 2, (thumbH - bh) / 2, bw, bh);
      }
      const scale = Math.min(thumbW / canvas.width, thumbH / canvas.height);
      const dw = canvas.width * scale;
      const dh = canvas.height * scale;
      context.drawImage(canvas, (thumbW - dw) / 2, (thumbH - dh) / 2, dw, dh);
    }
    urlToSave = canvas2.toDataURL('image/webp', 0.5);
    canvas2.remove();
  }
  const anchor = WebGAL.vm.getCurrentAnchor() ?? undefined;
  const pluginStates = WebGAL.pluginHost.serializeSlices();
  const saveData: ISaveData = {
    nowStageState: cloneDeep(stageStateManager.getLogicSnapshot()),
    backlog: saveBacklog, // 舞台数据
    index: index, // 存档的序号
    saveTime: new Date().toLocaleDateString() + ' ' + new Date().toLocaleTimeString('chinese', { hour12: false }), // 保存时间
    // 场景数据（含稳定持久化锚点，严禁混入 temp 变量）
    sceneData: {
      currentSentenceId: WebGAL.sceneManager.sceneData.currentSentenceId, // 当前语句ID
      sceneStack: cloneDeep(WebGAL.sceneManager.sceneData.sceneStack), // 场景栈
      sceneName: WebGAL.sceneManager.sceneData.currentScene.sceneName, // 场景名称
      sceneUrl: WebGAL.sceneManager.sceneData.currentScene.sceneUrl, // 场景url
      currentLocals: cloneDeep(WebGAL.sceneManager.sceneData.currentLocals), // 当前帧的局部变量
      ...(anchor ? { anchor } : {}),
    },
    previewImage: urlToSave,
    ...(Object.keys(pluginStates).length > 0 ? { pluginStates } : {}),
  };
  return saveData;
}
