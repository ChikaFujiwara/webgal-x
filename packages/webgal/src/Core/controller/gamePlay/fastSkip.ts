// 切换自动播放状态
import { stopAuto } from './autoPlay';
import styles from '@/UI/BottomControlPanel/bottomControlPanel.module.scss';
import { commitForward, forward, nextSentence } from '@/Core/controller/gamePlay/nextSentence';

import { WebGAL } from '@/Core/WebGAL';
import { webgalStore } from '@/store/store';
import { SYSTEM_CONFIG } from '@/config';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { commandType } from '@/Core/controller/scene/sceneInterface';
import { OpCode, type ICompiledScene } from '@webgal/compiler/ir';
import { getBooleanArgByKey } from '@/Core/util/getSentenceArg';

let temporaryFastTimeout: ReturnType<typeof setTimeout> | null = null;

const clearTemporaryFast = () => {
  if (temporaryFastTimeout !== null) clearTimeout(temporaryFastTimeout);
  temporaryFastTimeout = null;
};

/**
 * 设置 fast 按钮的激活与否
 * @param on
 */
export const setFastButton = (on: boolean) => {
  const autoIcon = document.getElementById('Button_ControlPanel_fast');
  if (autoIcon) {
    if (on) {
      autoIcon.className = styles.button_on;
    } else autoIcon.className = styles.singleButton;
  }
};

export const FAST_STOP_EVENT = 'webgal-fast-stop';
const INLINE_LINK_RE = /\[[^\]]+\]\([^)]*\blink=[^)\s]+[^)]*\)/;

export const hasInlineLink = (text: string | undefined | null): boolean => Boolean(text && INLINE_LINK_RE.test(text));

/**
 * 停止快进模式
 */
export const stopFast = () => {
  clearTemporaryFast();
  const wasFast = WebGAL.gameplay.isFast || WebGAL.gameplay.fastInterval !== null;
  WebGAL.gameplay.isFast = false;
  if (WebGAL.gameplay.fastInterval !== null) {
    clearInterval(WebGAL.gameplay.fastInterval);
    WebGAL.gameplay.fastInterval = null;
  }
  if (wasFast) {
    window.dispatchEvent(new CustomEvent(FAST_STOP_EVENT));
  }
};

/**
 * 开启快进
 */
export const startFast = (force = false) => {
  clearTemporaryFast();
  if (WebGAL.gameplay.fastInterval !== null) {
    return;
  }
  WebGAL.gameplay.isFast = true;
  const skipAll = force || webgalStore.getState().userData.optionData.skipAll;
  WebGAL.gameplay.fastInterval = setInterval(() => {
    if (!skipAll && !stageStateManager.getCalculationStageState().isRead) {
      stopFast();
      return;
    }
    const prevState = stageStateManager.getCalculationStageState();
    const prevDialogKey = prevState.currentDialogKey;
    const prevSegs = prevState.currentDialogSegments ?? [];
    nextSentence();
    const nextState = stageStateManager.getCalculationStageState();
    const nextSegs = nextState.currentDialogSegments ?? [];
    const didAdvanceDialog =
      nextState.currentDialogKey !== prevDialogKey || nextSegs.length !== prevSegs.length;
    const latestText = nextSegs[nextSegs.length - 1] ?? nextState.showText;
    if (didAdvanceDialog && hasInlineLink(latestText)) {
      stopFast();
      return;
    }
  }, SYSTEM_CONFIG.fast_timeout);
};

export const startTemporaryFast = (duration = 150) => {
  clearTemporaryFast();
  if (WebGAL.gameplay.fastInterval !== null) stopFast();
  WebGAL.gameplay.isFast = true;
  // 临时快进状态持续 duration 毫秒，供此期间的演出判断是否跳过动画。
  temporaryFastTimeout = setTimeout(() => {
    if (WebGAL.gameplay.fastInterval === null) {
      WebGAL.gameplay.isFast = false;
    }
    temporaryFastTimeout = null;
  }, duration);
};

// 判断是否是快进模式
export const isFast = function () {
  return WebGAL.gameplay.isFast;
};

/**
 * 停止快进模式与自动播放
 */
export const stopAll = () => {
  stopFast();
  stopAuto();
};

export type SkipSegmentReason = 'unread' | 'choice' | 'link' | 'scene_end' | 'blocked' | 'already_unread';

export interface ISkipSegmentResult {
  skipped: number;
  reason: SkipSegmentReason;
  sceneName?: string;
  sceneTitle?: string;
  sceneSummary?: string;
}

export const SKIP_TOAST_EVENT = 'webgal-skip-toast';

function emitSkipToast(result: ISkipSegmentResult) {
  window.dispatchEvent(new CustomEvent(SKIP_TOAST_EVENT, { detail: result }));
}

function isControlFlowOp(op: OpCode): boolean {
  return (
    op === OpCode.IF ||
    op === OpCode.ELSEIF ||
    op === OpCode.ELSE ||
    op === OpCode.WHILE ||
    op === OpCode.END_WHILE ||
    op === OpCode.JUMP_STATIC ||
    op === OpCode.JUMP_DYNAMIC ||
    op === OpCode.CALL_MACRO ||
    op === OpCode.RETURN
  );
}

function isEntryUnreadForCompiledScene(compiled: ICompiledScene, entryId: number): boolean {
  for (let pc = entryId; pc < compiled.instructions.length; pc++) {
    const instr = compiled.instructions[pc];
    if (instr.whenIdx !== undefined) {
      return !stageStateManager.getCalculationStageState().isRead;
    }
    if (instr.sayOrdinal !== undefined) {
      return !WebGAL.readHistoryManager.isSayRead(compiled.sceneId, instr.sayOrdinal);
    }
    if (isControlFlowOp(instr.op)) {
      return !stageStateManager.getCalculationStageState().isRead;
    }
    if (instr.op === OpCode.CALL_CMD) {
      const cmdName = instr.cmdName;
      if (
        cmdName === 'choose' ||
        cmdName === 'getUserInput' ||
        cmdName === 'end' ||
        cmdName === 'changeScene' ||
        cmdName === 'callScene' ||
        (cmdName === 'video' && Boolean(instr.staticArgs?.skipOff))
      ) {
        return false;
      }
    }
  }
  return false;
}

/**
 * 跳过当前已读段，在遇到未读句、选择枝、场景结束或不可跳过指令时停下并一次性提交渲染。
 */
export const skipReadSegment = (): ISkipSegmentResult => {
  const guiState = webgalStore.getState().GUI;
  if (
    guiState.showTitle ||
    guiState.showMenuPanel ||
    guiState.showBacklog ||
    guiState.showExtra ||
    WebGAL.sceneManager.lockSceneWrite ||
    WebGAL.vm.isBlocked() ||
    WebGAL.gameplay.performController.hasBlockingNextPerform()
  ) {
    return { skipped: 0, reason: 'blocked' };
  }

  stopAll();
  WebGAL.gameplay.performController.settleNonHoldPerforms(false);

  const startScene = WebGAL.sceneManager.sceneData.currentScene;
  const startSceneName = startScene.sceneName;
  const sentenceList = startScene.sentenceList;
  const entryId = WebGAL.sceneManager.sceneData.currentSentenceId;

  if (entryId < sentenceList.length) {
    const entrySent = sentenceList[entryId];
    const isInteractive = entrySent.command === commandType.choose || entrySent.command === commandType.getUserInput;
    const startCompiled = WebGAL.vm.currentScene;
    const useCompiled = Boolean(startCompiled && startCompiled.sceneName === startSceneName);
    const isEntryUnread = useCompiled
      ? isEntryUnreadForCompiledScene(startCompiled!, entryId)
      : !WebGAL.readHistoryManager.isSentenceRead(startSceneName, entryId);
    if (!isInteractive && isEntryUnread) {
      const res: ISkipSegmentResult = { skipped: 0, reason: 'already_unread' };
      emitSkipToast(res);
      return res;
    }
  }

  const MAX_SKIP_STEPS = 5000;
  let skipped = 0;
  let advanced = false;
  let lastSkippedId = entryId;
  let reason: SkipSegmentReason = 'scene_end';

  WebGAL.gameplay.isFast = true;
  try {
    for (let step = 0; step < MAX_SKIP_STEPS; step++) {
      if (WebGAL.sceneManager.lockSceneWrite) {
        reason = 'scene_end';
        break;
      }
      const currentScene = WebGAL.sceneManager.sceneData.currentScene;
      if (currentScene.sceneName !== startSceneName) {
        reason = 'scene_end';
        break;
      }

      if (WebGAL.vm.isBlocked()) {
        reason =
          WebGAL.vm.state === 'WAITING_IO'
            ? 'scene_end'
            : WebGAL.vm.state === 'SUSPENDED_INPUT'
              ? 'choice'
              : 'blocked';
        break;
      }

      const currentId = WebGAL.sceneManager.sceneData.currentSentenceId;
      if (currentId >= currentScene.sentenceList.length) {
        if (WebGAL.sceneManager.sceneData.sceneStack.length > 0) {
          forward();
          advanced = true;
        }
        reason = 'scene_end';
        break;
      }

      const sent = currentScene.sentenceList[currentId];
      if (sent.command === commandType.end) {
        reason = 'scene_end';
        break;
      }

      if (sent.command === commandType.choose || sent.command === commandType.getUserInput) {
        forward();
        advanced = true;
        reason = 'choice';
        break;
      }

      if (sent.command === commandType.video && getBooleanArgByKey(sent, 'skipOff')) {
        forward();
        advanced = true;
        reason = 'blocked';
        break;
      }

      const compiled = WebGAL.vm.currentScene;
      const isCurrentRead =
        compiled && compiled.sceneName === startSceneName
          ? WebGAL.readHistoryManager.isCompiledInstructionRead(compiled, currentId)
          : WebGAL.readHistoryManager.isSentenceRead(startSceneName, currentId);
      if (!isCurrentRead) {
        forward();
        advanced = true;
        reason = 'unread';
        break;
      }

      const prevState = stageStateManager.getCalculationStageState();
      const prevDialogKey = prevState.currentDialogKey;
      const prevSegs = prevState.currentDialogSegments ?? [];

      const didForward = forward();
      if (!didForward) {
        reason =
          WebGAL.sceneManager.lockSceneWrite || WebGAL.vm.state === 'WAITING_IO'
            ? 'scene_end'
            : WebGAL.vm.state === 'SUSPENDED_INPUT'
              ? 'choice'
              : 'blocked';
        break;
      }
      advanced = true;

      const nextState = stageStateManager.getCalculationStageState();
      const nextSegs = nextState.currentDialogSegments ?? [];
      const didAdvanceDialog =
        nextState.currentDialogKey !== prevDialogKey || nextSegs.length !== prevSegs.length;
      if (didAdvanceDialog && !nextState.isRead) {
        reason = 'unread';
        break;
      }

      lastSkippedId = currentId;
      skipped++;

      const latestText = nextSegs[nextSegs.length - 1] ?? nextState.showText;
      if (didAdvanceDialog && hasInlineLink(latestText)) {
        reason = 'link';
        break;
      }

      if (
        WebGAL.gameplay.performController.hasPendingBlockingStateCalculationPerform() ||
        WebGAL.vm.state === 'SUSPENDED_INPUT'
      ) {
        reason = 'choice';
        break;
      }
      if (WebGAL.vm.state === 'SUSPENDED_PERFORM') {
        reason = 'blocked';
        break;
      }
      if (WebGAL.sceneManager.lockSceneWrite || WebGAL.vm.state === 'WAITING_IO') {
        reason = 'scene_end';
        break;
      }
    }
  } finally {
    WebGAL.gameplay.isFast = false;
    if (advanced && !WebGAL.sceneManager.lockSceneWrite) {
      commitForward();
    }
  }

  const meta =
    skipped > 0 ? WebGAL.sceneMetaManager.resolveForScene(startScene, entryId, lastSkippedId) : null;
  const result: ISkipSegmentResult = {
    skipped,
    reason,
    ...(skipped > 0
      ? {
          sceneName: startSceneName,
          sceneTitle: meta?.title,
          sceneSummary: meta?.summary,
        }
      : {}),
  };
  emitSkipToast(result);
  return result;
};

/**
 * 切换快进模式
 */
export const switchFast = () => {
  // 现在正在快进
  if (WebGAL.gameplay.fastInterval !== null) {
    stopFast();
  } else {
    // 当前不在快进
    startFast();
  }
};
