import { loadCompiledScene } from './sceneLoader';
import { logger } from '../../util/logger';
import { continueSentence } from '@/Core/controller/gamePlay/nextSentence';
import { clearPrefetchLinks } from '@/Core/util/prefetcher/assetsPrefetcher';
import { WebGAL } from '@/Core/WebGAL';

/**
 * 切换场景（统一通过 VM.WAITING_IO 异步收敛）
 */
export const changeScene = (sceneUrl: string, sceneName: string) => {
  if (WebGAL.vm.state === 'WAITING_IO' || WebGAL.sceneManager.lockSceneWrite) {
    return;
  }
  WebGAL.sceneManager.clearPendingInlineLinkReturn();
  WebGAL.sceneManager.setActiveReturnDialog(null);
  const isFastPreviewSceneWrite = WebGAL.gameplay.isFastPreview;
  let shouldAutoNext = false;

  const sceneWritePromise = WebGAL.vm
    .transitionToWaitingIO(async (isLatest) => {
      const { compiled, scene } = await loadCompiledScene(sceneUrl, sceneName);
      if (!isLatest()) return;
      WebGAL.sceneManager.sceneData.currentScene = scene;
      WebGAL.sceneManager.sceneData.currentSentenceId = 0;
      if (compiled) {
        WebGAL.vm.loadScene(compiled, 0);
      } else {
        WebGAL.vm.reset();
      }
      clearPrefetchLinks();
      WebGAL.sceneManager.settledScenes.add(scene.sceneUrl);
      WebGAL.flowchartManager.waitForCurrentSceneDialog();
      logger.debug('现在切换场景，切换后的结果：', WebGAL.sceneManager.sceneData);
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
      if (WebGAL.sceneManager.sceneWritePromise === sceneWritePromise) {
        WebGAL.sceneManager.sceneWritePromise = null;
      }
      logger.error('场景调用错误', e);
    });

  WebGAL.sceneManager.sceneWritePromise = sceneWritePromise;
};
