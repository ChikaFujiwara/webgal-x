import { logger } from '../../util/logger';
import { sceneFetcher } from '../scene/sceneFetcher';
import { loadCompiledScene, resolveScenePcForRestore } from '../scene/sceneLoader';
import { sceneParser } from '../../parser/sceneParser';
import { isMacroSceneUrl } from '@/Core/Modules/macro';
import { IStageState } from '@/Core/Modules/stage/stageInterface';
import { webgalStore } from '@/store/store';
import { setVisibility } from '@/store/GUIReducer';
import { runScript } from '@/Core/controller/gamePlay/runScript';
import { stopAllPerform } from '@/Core/controller/gamePlay/stopAllPerform';
import cloneDeep from 'lodash/cloneDeep';

import { WebGAL } from '@/Core/WebGAL';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { commandType, ISentence } from '@/Core/controller/scene/sceneInterface';
import { getBooleanArgByKey } from '@/Core/util/getSentenceArg';
import { createSayPerform } from '@/Core/gameScripts/say/createSayPerform';
import { parseTempAnimation } from '@/Core/gameScripts/setTempAnimation';
import { isRelativeAnimation } from '@/Core/Modules/animationFunctions';

/**
 * 恢复演出的方式：
 * - rerun：重新执行语句（默认）
 * - rebuildSayPerform：只重建对话演出，不重新执行语句
 * - skip：不恢复
 */
type RestoreMode = 'rerun' | 'rebuildSayPerform' | 'skip';

/**
 * 需要特殊处理的语句，以及如何处理。不在表中的语句按 rerun 处理
 */
const specialRestoreScripts: Array<{ isMatch: (script: ISentence) => boolean; mode: RestoreMode }> = [
  // 正文和分段已经在存档中，只重建演出，不能重跑 say 再追加一次 concat
  {
    isMatch: (script) => script.command === commandType.say,
    mode: 'rebuildSayPerform',
  },
  // 存档已保存了动画执行后的舞台状态，相对动画重新执行会在此基础上再叠加一次，因此不重播
  {
    isMatch: (script) => script.command === commandType.setTempAnimation && parseTempAnimation(script).relative,
    mode: 'skip',
  },
  {
    isMatch: (script) => script.command === commandType.setAnimation && isRelativeAnimation(script.content),
    mode: 'skip',
  },
];

function getRestoreMode(script: ISentence): RestoreMode {
  return specialRestoreScripts.find((item) => item.isMatch(script))?.mode ?? 'rerun';
}

/**
 * 恢复演出
 */
export const restorePerform = (skipAnimation = false) => {
  const stageState = stageStateManager.getCalculationStageState();
  const performToRestore = cloneDeep(stageState.PerformList);
  // 清除状态表中演出序列
  stageStateManager.removeAllPerform();
  WebGAL.gameplay.performController.beginCollectingPerforms();
  try {
    performToRestore.forEach((e) => {
      const restoreMode = getRestoreMode(e.script);
      if (restoreMode === 'skip') {
        return;
      }
      if (restoreMode === 'rebuildSayPerform') {
        if (stageState.isDialogNotend === undefined) {
          stageStateManager.setStage('isDialogNotend', getBooleanArgByKey(e.script, 'notend') ?? false);
        }
        WebGAL.gameplay.performController.arrangeNewPerform(createSayPerform(e.script), e.script);
        return;
      }
      runScript(e.script);
    });
  } finally {
    WebGAL.gameplay.performController.endCollectingPerforms();
  }
  stageStateManager.commit({ applyPixiEffects: false, skipAnimation });
  WebGAL.gameplay.performController.commitPendingPerforms();
  stageStateManager.applyCommittedPixiEffects();
};

/**
 * 从 backlog 跳转至一个先前的状态
 * @param index
 * @param refetchScene
 */
export const jumpFromBacklog = (index: number, refetchScene = true) => {
  WebGAL.sceneManager.clearPendingInlineLinkReturn();
  WebGAL.sceneManager.setActiveReturnDialog(null);
  const dispatch = webgalStore.dispatch;
  const backlogFile = WebGAL.backlogManager.getBacklog()[index];
  logger.debug('读取的backlog数据', backlogFile);

  const applyBacklogRestore = (loadedCompiled: any | null) => {
    const restoredPc = resolveScenePcForRestore(
      loadedCompiled,
      backlogFile.saveScene.anchor,
      backlogFile.saveScene.currentSentenceId,
    );
    WebGAL.sceneManager.sceneData.currentSentenceId = restoredPc;
    WebGAL.sceneManager.sceneData.sceneStack = cloneDeep(backlogFile.saveScene.sceneStack);
    WebGAL.sceneManager.sceneData.currentLocals = cloneDeep(backlogFile.saveScene.currentLocals ?? {});
    WebGAL.vm.clearTempVars();
    WebGAL.pluginHost.deserializeSlices(backlogFile.pluginStates);
    if (loadedCompiled) {
      WebGAL.vm.loadScene(loadedCompiled, restoredPc);
    }

    stopAllPerform();

    for (let i = WebGAL.backlogManager.getBacklog().length - 1; i > index; i--) {
      WebGAL.backlogManager.getBacklog().pop();
    }

    WebGAL.backlogManager.isSaveBacklogNext = true;

    const newStageState: IStageState = cloneDeep(backlogFile.currentStageState);
    newStageState.isRead = true;
    stageStateManager.replaceCalculationStageState(newStageState);

    restorePerform();

    dispatch(setVisibility({ component: 'showBacklog', visibility: false }));
    dispatch(setVisibility({ component: 'showTextBox', visibility: true }));
    WebGAL.gameplay.pixiStage?.requestRender();
  };

  if (!refetchScene) {
    applyBacklogRestore(WebGAL.vm.currentScene);
    return;
  }

  void WebGAL.vm.transitionToWaitingIO(async (isLatest) => {
    let loadedCompiled = null;
    if (isMacroSceneUrl(backlogFile.saveScene.sceneUrl)) {
      const macroScene = await WebGAL.macroManager.resolveMacroScene(
        backlogFile.saveScene.sceneUrl,
        sceneFetcher,
        sceneParser,
      );
      if (!isLatest()) return;
      if (macroScene) {
        WebGAL.sceneManager.sceneData.currentScene = macroScene;
      }
    } else {
      const res = await loadCompiledScene(backlogFile.saveScene.sceneUrl, backlogFile.saveScene.sceneName);
      if (!isLatest()) return;
      loadedCompiled = res.compiled;
      WebGAL.sceneManager.sceneData.currentScene = res.scene;
      WebGAL.sceneManager.settledScenes.add(res.scene.sceneUrl);
    }
    applyBacklogRestore(loadedCompiled);
  });
};
