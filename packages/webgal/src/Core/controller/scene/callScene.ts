import { loadCompiledScene } from './sceneLoader';
import { logger } from '../../util/logger';
import { continueSentence } from '@/Core/controller/gamePlay/nextSentence';
import { clearPrefetchLinks } from '@/Core/util/prefetcher/assetsPrefetcher';
import { WebGAL } from '@/Core/WebGAL';
import { IGameVar } from '@/Core/Modules/stage/stageInterface';
import { MAX_SCENE_STACK_DEPTH } from '@/Core/Modules/scene';

/**
 * 调用场景（统一通过 VM.WAITING_IO 异步收敛）
 */
export const callScene = (sceneUrl: string, sceneName: string, locals: IGameVar = {}, writeReturnTo?: string) => {
  if (WebGAL.vm.state === 'WAITING_IO' || WebGAL.sceneManager.lockSceneWrite) {
    return;
  }
  if (WebGAL.sceneManager.sceneData.sceneStack.length >= MAX_SCENE_STACK_DEPTH) {
    logger.error(`场景调用层数超过 ${MAX_SCENE_STACK_DEPTH}，可能存在 callScene 无限递归`, sceneUrl);
    return;
  }
  const isFastPreviewSceneWrite = WebGAL.gameplay.isFastPreview;
  let shouldAutoNext = false;
  WebGAL.sceneManager.pushFrame(locals, writeReturnTo);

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
      logger.debug('现在调用场景，调用结果：', WebGAL.sceneManager.sceneData);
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
      WebGAL.sceneManager.popFrame();
      if (WebGAL.sceneManager.sceneWritePromise === sceneWritePromise) {
        WebGAL.sceneManager.sceneWritePromise = null;
      }
      logger.error('场景调用错误', e);
    });

  WebGAL.sceneManager.sceneWritePromise = sceneWritePromise;
};
