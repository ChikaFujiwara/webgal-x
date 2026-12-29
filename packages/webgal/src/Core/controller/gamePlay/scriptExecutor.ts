import { commandType, ISentence } from '@/Core/controller/scene/sceneInterface';
import { runScript } from './runScript';
import { logger } from '../../util/logger';
import { returnFromScene, trySyncReturnFromScene } from '../scene/returnFromScene';
import { webgalStore } from '@/store/store';
import { getValueFromState, getValueFromStateElseKey, resolveSetVarValue } from '@/Core/gameScripts/setVar';
import { evaluateCondition } from '@/Core/util/expressionEvaluator';
import cloneDeep from 'lodash/cloneDeep';
import { WebGAL } from '@/Core/WebGAL';
import { getBooleanArgByKey, getStringArgByKey } from '@/Core/util/getSentenceArg';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { jumpToLabel } from '@/Core/gameScripts/label/jumpToLabel';
import { prefetchCurrentSceneByProgress } from '@/Core/util/prefetcher/progressPrefetcher';
import { WEBGAL_NONE } from '@/Core/constants';
import { createSayPerform } from '@/Core/gameScripts/say/createSayPerform';
import { IReturnDialogSnapshot, MAX_SCENE_STACK_DEPTH } from '@/Core/Modules/scene';
import { IGameVar } from '@/Core/Modules/stage/stageInterface';

const MAX_CONTROL_STEPS = 10_000;
const MAX_COMMAND_STEPS = 1_000;
const ASSET_EMPTY_RE = /^\.\/game\/(background|figure|bgm|vocal|video|se)\/(none)?$/;
const ASSET_DOUBLE_PREFIX_RE = /^\.\/game\/(?:background|figure|bgm|vocal|video|se)\/((?:\.\/game\/|https?:\/\/).*)$/;
const MACRO_META_ARGS = new Set(['when', 'next', 'continue', 'writeReturnTo', '*', 'inheritArgs']);

const normalizeInterpolatedAssetPath = (value: string): string => {
  if (value === WEBGAL_NONE || ASSET_EMPTY_RE.test(value)) return '';
  const dupMatch = ASSET_DOUBLE_PREFIX_RE.exec(value);
  if (dupMatch) return dupMatch[1];
  return value;
};

const restoreMacroArgType = (value: string | boolean | number): string | boolean | number => {
  if (typeof value !== 'string') return value;
  if (value === 'true' || value === 'false') return value === 'true';
  if (value !== '' && !isNaN(Number(value))) return Number(value);
  return value;
};

export interface ScriptExecutionContext {
  sceneName: string;
  sentenceId: number;
}

export interface ScriptExecutionOptions {
  beforeSentenceExecute?: (context: ScriptExecutionContext) => void;
}

export const whenChecker = (whenValue: string | undefined): boolean => {
  if (whenValue === undefined) {
    return true;
  }
  return evaluateCondition(whenValue, getValueFromState);
};

const applyReturnDialog = (dialog: IReturnDialogSnapshot) => {
  const segments = dialog.currentDialogSegments.length > 0 ? [...dialog.currentDialogSegments] : [dialog.showText];
  stageStateManager.setStage('currentConcatDialogPrev', '');
  stageStateManager.setStage('showText', dialog.showText);
  stageStateManager.setStage('currentDialogSegments', segments);
  stageStateManager.setStage('isDialogNotend', false);
  stageStateManager.setStage('showName', dialog.showName);
  stageStateManager.setStage('showTextSize', dialog.showTextSize);
  stageStateManager.setStage('currentDialogKey', Math.random().toString());
  stageStateManager.setStage('vocal', '');
  stageStateManager.setStage('playVocal', '');
  stageStateManager.setStage('isRead', dialog.isRead);
  WebGAL.gameplay.performController.unmountPerform('vocal-play', true);

  const syntheticSentence: ISentence = {
    command: commandType.say,
    commandRaw: dialog.showName,
    content: dialog.showText,
    args: [],
    sentenceAssets: [],
    subScene: [],
    inlineComment: '',
    isLineBreakHolder: false,
  };
  WebGAL.gameplay.performController.arrangeNewPerform(createSayPerform(syntheticSentence), syntheticSentence);
};

const interpolationOneItem = (content: string): string => {
  let retContent = content;
  const contentExp = retContent.match(/(?<!\\)\{(.*?)\}/g);
  if (contentExp !== null) {
    contentExp.forEach((e) => {
      const contentVarValue = getValueFromStateElseKey(e.replace(/(?<!\\)\{(.*)\}/, '$1'));
      retContent = retContent.replace(e, contentVarValue);
    });
  }
  return retContent.replace(/\\{/g, '{').replace(/\\}/g, '}');
};

const isControlCommand = (cmd: commandType): boolean =>
  cmd === commandType.jumpLabel ||
  cmd === commandType.if ||
  cmd === commandType.elseif ||
  cmd === commandType.else ||
  cmd === commandType.endif ||
  cmd === commandType.while ||
  cmd === commandType.endWhile ||
  cmd === commandType.macro ||
  cmd === commandType.endMacro ||
  cmd === commandType.callMacro ||
  cmd === commandType.return;

/**
 * Iterative script executor:
 * - Default AOT path: delegates directly to `WebGAL.vm.stepForward(...)` (zero cloneDeep, zero regex interpolation).
 * - Optional legacy `IScene` fallback (for `@webgal/plugin-runtime-parser` uncompiled scenes):
 *   also uses an iterative `while (true)` loop with separated control/command budgets — zero recursion!
 */
export const scriptExecutor = (_depth = 0, options: ScriptExecutionOptions = {}) => {
  prefetchCurrentSceneByProgress();

  // Primary AOT Microkernel VM execution path
  if (WebGAL.vm.currentScene) {
    WebGAL.vm.stepForward({
      maxControlSteps: MAX_CONTROL_STEPS,
      maxCommandSteps: MAX_COMMAND_STEPS,
      onBeforeInstruction: (scene, pc) => {
        options.beforeSentenceExecute?.({
          sceneName: scene.sceneName,
          sentenceId: pc,
        });
      },
    });
    return;
  }

  // Iterative fallback for uncompiled raw `IScene` (only when runtime-parser plugin is active)
  let controlSteps = 0;
  let commandSteps = 0;

  while (true) {
    const currentScene = WebGAL.sceneManager.sceneData.currentScene;
    const sentenceId = WebGAL.sceneManager.sceneData.currentSentenceId;

    if (sentenceId > currentScene.sentenceList.length - 1) {
      WebGAL.sceneManager.setActiveReturnDialog(null);
      if (webgalStore.getState().GUI.isInReplayMode && WebGAL.sceneManager.sceneData.sceneStack.length === 0) {
        WebGAL.galleryManager.exitSceneReplay();
        return;
      }
      if (trySyncReturnFromScene()) {
        if (++controlSteps > MAX_CONTROL_STEPS) {
          logger.error('forward 中控制流步数超过限制');
          return;
        }
        continue;
      }
      returnFromScene();
      return;
    }

    options.beforeSentenceExecute?.({
      sceneName: currentScene.sceneName,
      sentenceId,
    });

    const currentScript: ISentence = cloneDeep(currentScene.sentenceList[sentenceId]);
    if (isControlCommand(currentScript.command)) {
      if (++controlSteps > MAX_CONTROL_STEPS) {
        logger.error('forward 中控制流步数超过限制，可能存在死循环');
        return;
      }
    } else if (++commandSteps > MAX_COMMAND_STEPS) {
      logger.error('forward 中执行的语句数量超过限制，可能存在 -next 死循环');
      return;
    }

    if (
      webgalStore.getState().GUI.isInReplayMode &&
      WebGAL.galleryManager.shouldStopReplayBeforeSentence(currentScene.sceneName, sentenceId, currentScript)
    ) {
      WebGAL.galleryManager.exitSceneReplay();
      return;
    }

    currentScript.content = normalizeInterpolatedAssetPath(interpolationOneItem(currentScript.content));
    currentScript.args.forEach((arg) => {
      if (arg.value && typeof arg.value === 'string') {
        arg.value = normalizeInterpolatedAssetPath(interpolationOneItem(arg.value));
      }
    });

    const whenValue = getStringArgByKey(currentScript, 'when');
    if (whenValue && !whenChecker(whenValue)) {
      WebGAL.sceneManager.sceneData.currentSentenceId++;
      continue;
    }

    if (currentScript.command === commandType.jumpLabel) {
      const isJumped = jumpToLabel(currentScript.content);
      if (!isJumped) {
        logger.warn(`未找到标签 ${currentScript.content}，跳过 jumpLabel`);
        WebGAL.sceneManager.sceneData.currentSentenceId++;
      }
      const returnDialog = WebGAL.sceneManager.consumeActiveReturnDialog();
      if (returnDialog) {
        applyReturnDialog(returnDialog);
        return;
      }
      continue;
    }

    if (currentScript.command === commandType.if) {
      if (whenChecker(currentScript.content)) {
        WebGAL.sceneManager.sceneData.currentSentenceId++;
      } else {
        const list = currentScene.sentenceList;
        let nextIdx = currentScript.branchNext;
        let jumped = false;
        while (nextIdx !== undefined && nextIdx < list.length) {
          const branch = list[nextIdx];
          if (branch.command === commandType.elseif) {
            if (whenChecker(interpolationOneItem(branch.content))) {
              WebGAL.sceneManager.sceneData.currentSentenceId = nextIdx + 1;
              jumped = true;
              break;
            }
            nextIdx = branch.branchNext;
          } else if (branch.command === commandType.else || branch.command === commandType.endif) {
            WebGAL.sceneManager.sceneData.currentSentenceId = nextIdx + 1;
            jumped = true;
            break;
          } else {
            break;
          }
        }
        if (!jumped) {
          WebGAL.sceneManager.sceneData.currentSentenceId =
            currentScript.blockEnd !== undefined ? currentScript.blockEnd + 1 : sentenceId + 1;
        }
      }
      continue;
    }

    if (currentScript.command === commandType.elseif || currentScript.command === commandType.else) {
      WebGAL.sceneManager.sceneData.currentSentenceId =
        currentScript.blockEnd !== undefined ? currentScript.blockEnd + 1 : sentenceId + 1;
      continue;
    }

    if (currentScript.command === commandType.endif) {
      WebGAL.sceneManager.sceneData.currentSentenceId++;
      continue;
    }

    if (currentScript.command === commandType.while) {
      WebGAL.sceneManager.sceneData.currentSentenceId = whenChecker(currentScript.content)
        ? sentenceId + 1
        : currentScript.blockEnd !== undefined
        ? currentScript.blockEnd + 1
        : sentenceId + 1;
      continue;
    }

    if (currentScript.command === commandType.endWhile) {
      WebGAL.sceneManager.sceneData.currentSentenceId = currentScript.jumpTarget ?? sentenceId + 1;
      continue;
    }

    if (currentScript.command === commandType.macro) {
      WebGAL.sceneManager.sceneData.currentSentenceId =
        currentScript.blockEnd !== undefined ? currentScript.blockEnd + 1 : sentenceId + 1;
      continue;
    }

    if (currentScript.command === commandType.endMacro) {
      if (trySyncReturnFromScene()) {
        continue;
      }
      WebGAL.sceneManager.sceneData.currentSentenceId++;
      continue;
    }

    if (currentScript.command === commandType.return) {
      const returnValue = currentScript.content ? resolveSetVarValue(currentScript.content) : '';
      if (trySyncReturnFromScene(returnValue)) {
        continue;
      }
      returnFromScene(returnValue);
      return;
    }

    if (currentScript.command === commandType.callMacro) {
      const macroDef = WebGAL.macroManager.getMacro(currentScript.content, currentScene.sceneUrl);
      if (!macroDef) {
        logger.warn(`Macro not found: ${currentScript.content}`);
        WebGAL.sceneManager.sceneData.currentSentenceId++;
        continue;
      }
      if (WebGAL.sceneManager.sceneData.sceneStack.length >= MAX_SCENE_STACK_DEPTH) {
        logger.error(`场景/宏调用层数超过 ${MAX_SCENE_STACK_DEPTH}，可能存在无限递归`, currentScript.content);
        WebGAL.sceneManager.sceneData.currentSentenceId++;
        continue;
      }
      const inheritArgs =
        (getBooleanArgByKey(currentScript, '*') ?? false) ||
        (getBooleanArgByKey(currentScript, 'inheritArgs') ?? false);
      const locals: IGameVar = cloneDeep(macroDef.defaultArgs);
      if (inheritArgs) {
        Object.assign(locals, cloneDeep(WebGAL.sceneManager.sceneData.currentLocals));
      }
      let writeReturnTo: string | undefined;
      for (const arg of currentScript.args) {
        if (arg.key === 'writeReturnTo' && typeof arg.value === 'string') {
          writeReturnTo = arg.value;
          continue;
        }
        if (MACRO_META_ARGS.has(arg.key)) continue;
        locals[arg.key] = restoreMacroArgType(arg.value);
      }
      WebGAL.sceneManager.cacheScene(currentScene);
      WebGAL.sceneManager.pushFrame(locals, writeReturnTo);
      WebGAL.sceneManager.sceneData.currentScene = macroDef.scene;
      WebGAL.sceneManager.sceneData.currentSentenceId = 0;
      continue;
    }

    if (WebGAL.sceneManager.activeReturnDialog) {
      if (currentScript.command === commandType.say) {
        const returnDialog = WebGAL.sceneManager.consumeActiveReturnDialog();
        if (returnDialog) {
          applyReturnDialog(returnDialog);
          return;
        }
      } else if (
        currentScript.command === commandType.changeScene ||
        currentScript.command === commandType.end ||
        currentScript.command === commandType.callScene
      ) {
        WebGAL.sceneManager.setActiveReturnDialog(null);
      }
    }

    WebGAL.readHistoryManager.checkIsRead();
    runScript(currentScript);
    const isNext = getBooleanArgByKey(currentScript, 'next') ?? false;
    const hasNotEnd = getBooleanArgByKey(currentScript, 'notend') ?? false;
    const isSaveBacklog = currentScript.command === commandType.say && !hasNotEnd;
    const hasPendingBlockingStateCalculationPerform =
      WebGAL.gameplay.performController.hasPendingBlockingStateCalculationPerform();

    if (isNext && !hasPendingBlockingStateCalculationPerform && !WebGAL.sceneManager.lockSceneWrite) {
      WebGAL.sceneManager.sceneData.currentSentenceId++;
      if (isSaveBacklog) {
        WebGAL.backlogManager.saveCurrentStateToBacklog();
      }
      continue;
    }

    WebGAL.sceneManager.sceneData.currentSentenceId++;
    if (isSaveBacklog) {
      WebGAL.backlogManager.saveCurrentStateToBacklog();
    }
    return;
  }
};
