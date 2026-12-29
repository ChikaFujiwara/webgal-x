import { sceneFetcher } from './sceneFetcher';
import { loadCompiledScene } from './sceneLoader';
import { sceneParser } from '../../parser/sceneParser';
import { logger } from '../../util/logger';
import { continueSentence } from '@/Core/controller/gamePlay/nextSentence';
import { ISceneEntry } from '@/Core/Modules/scene';
import { isMacroSceneUrl } from '@/Core/Modules/macro';
import cloneDeep from 'lodash/cloneDeep';
import { WebGAL } from '@/Core/WebGAL';

/**
 * 恢复场景（统一通过 VM.WAITING_IO 异步收敛）
 */
export const restoreScene = (entry: ISceneEntry) => {
  if (WebGAL.vm.state === 'WAITING_IO' || WebGAL.sceneManager.lockSceneWrite) {
    return;
  }
  const isFastPreviewSceneWrite = WebGAL.gameplay.isFastPreview;
  let shouldAutoNext = false;

  const sceneWritePromise = WebGAL.vm
    .transitionToWaitingIO(async (isLatest) => {
      if (isMacroSceneUrl(entry.sceneUrl)) {
        const macroScene = await WebGAL.macroManager.resolveMacroScene(entry.sceneUrl, sceneFetcher, sceneParser);
        if (!isLatest()) return;
        if (!macroScene) {
          throw new Error(`Unable to restore macro scene: ${entry.sceneUrl}`);
        }
        WebGAL.sceneManager.sceneData.currentScene = macroScene;
        WebGAL.sceneManager.sceneData.currentSentenceId = entry.continueLine + 1;
        WebGAL.sceneManager.setActiveReturnDialog(entry.returnDialog ? cloneDeep(entry.returnDialog) : null);
        shouldAutoNext = !isFastPreviewSceneWrite;
        return;
      }

      const { compiled, scene } = await loadCompiledScene(entry.sceneUrl, entry.sceneName);
      if (!isLatest()) return;
      WebGAL.sceneManager.sceneData.currentScene = scene;
      const nextPc = entry.continueLine + 1;
      WebGAL.sceneManager.sceneData.currentSentenceId = nextPc;
      if (compiled) {
        WebGAL.vm.loadScene(compiled, nextPc);
      }
      WebGAL.sceneManager.setActiveReturnDialog(entry.returnDialog ? cloneDeep(entry.returnDialog) : null);
      logger.debug('现在恢复场景，恢复后场景：', WebGAL.sceneManager.sceneData.currentScene);
      shouldAutoNext = !isFastPreviewSceneWrite;
    })
    .then(({ applied }) => {
      if (WebGAL.sceneManager.sceneWritePromise === sceneWritePromise) {
        WebGAL.sceneManager.sceneWritePromise = null;
      }
      if (applied && shouldAutoNext) {
        continueSentence();
      }
    })
    .catch((e) => {
      WebGAL.sceneManager.setActiveReturnDialog(null);
      if (WebGAL.sceneManager.sceneWritePromise === sceneWritePromise) {
        WebGAL.sceneManager.sceneWritePromise = null;
      }
      logger.error('场景调用错误', e);
    });

  WebGAL.sceneManager.sceneWritePromise = sceneWritePromise;
};
