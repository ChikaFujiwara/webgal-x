import { ISentence } from '@/Core/controller/scene/sceneInterface';
import { IPerform } from '@/Core/Modules/perform/performInterface';
// import {getRandomPerformName} from '../../../util/getRandomPerformName';
import styles from '@/Stage/stage.module.scss';
import { webgalStore } from '@/store/store';
import { getBooleanArgByKey, getNumberArgByKey, getStringArgByKey } from '@/Core/util/getSentenceArg';
import { unlockCgInUserData } from '@/store/userDataReducer';
import { logger } from '@/Core/util/logger';
import { ITransform } from '@/Core/Modules/stage/stageInterface';
import { generateTransformAnimationObj } from '@/Core/controller/stage/pixi/animations/generateTransformAnimationObj';
import { generateTimelineObj } from '@/Core/controller/stage/pixi/animations/timeline';
import { AnimationFrame } from '@/Core/Modules/animations';
import cloneDeep from 'lodash/cloneDeep';
import { applyAnimationEndState, getAnimateDuration, getExitDuration } from '@/Core/Modules/animationFunctions';
import { WebGAL } from '@/Core/WebGAL';
import { DEFAULT_BG_OUT_DURATION } from '@/Core/constants';
import localforage from 'localforage';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { wrapAnimationWithMaskTransition } from '@/Core/controller/stage/pixi/animations/maskTransition';
import { parseTransformFrame } from '../parseTransformFrame';

/**
 * 进行背景图片的切换
 * @param sentence 语句
 * @return {IPerform}
 */
export const changeBg = (sentence: ISentence): IPerform => {
  const url = sentence.content;
  const unlockName = getStringArgByKey(sentence, 'unlockname') ?? '';
  const series = getStringArgByKey(sentence, 'series') ?? 'default';
  const order = getNumberArgByKey(sentence, 'order') ?? 0;
  const transformString = getStringArgByKey(sentence, 'transform');
  const explicitDuration = getNumberArgByKey(sentence, 'duration');
  const explicitExitDuration = getNumberArgByKey(sentence, 'exitDuration');
  let duration = explicitDuration ?? DEFAULT_BG_OUT_DURATION;
  const enterDuration = getNumberArgByKey(sentence, 'enterDuration') ?? duration;
  duration = enterDuration;
  const exitDuration = explicitExitDuration ?? DEFAULT_BG_OUT_DURATION;
  const ease = getStringArgByKey(sentence, 'ease') ?? '';
  const ignoreDefault = getBooleanArgByKey(sentence, 'ignoreDefault') ?? false;
  const maskFile = getStringArgByKey(sentence, 'mask') ?? '';
  const maskInvert = getBooleanArgByKey(sentence, 'maskInvert') ?? false;
  const maskFeather = getNumberArgByKey(sentence, 'maskFeather') ?? 0.12;

  const dispatch = webgalStore.dispatch;
  if (url !== '') {
    WebGAL.galleryManager.recordCgUnlock(url);
  }
  if (unlockName !== '') {
    dispatch(unlockCgInUserData({ name: unlockName, url, series, order }));
    const userDataState = webgalStore.getState().userData;
    localforage.setItem(WebGAL.gameKey, userDataState).then(() => {});
  }

  /**
   * 判断背景 URL 是否发生了变化
   */
  const isUrlChanged = stageStateManager.getCalculationStageState().bgName !== sentence.content;

  const enterAnimation = getStringArgByKey(sentence, 'enter');
  const exitAnimation = getStringArgByKey(sentence, 'exit');

  /**
   * 删掉相关 Effects，因为已经移除了
   */
  let resolvedExitPerformDuration: number | null = null;
  if (isUrlChanged) {
    // 必须先卸载旧的动画演出：它的 stopFunction 会写回终态，晚于清空 effects 会把旧变换复活
    WebGAL.gameplay.performController.unmountPerform(`animation-bg-main`, true);
    stageStateManager.removeEffectByTargetId(`bg-main`);
    stageStateManager.removeAnimationSettingsByTarget(`bg-main`);
    if (url === '') {
      const offTarget = 'bg-main-off';
      if (exitAnimation) {
        stageStateManager.updateAnimationSettings({
          target: offTarget,
          key: 'exitAnimationName',
          value: exitAnimation,
        });
        stageStateManager.updateAnimationSettings({
          target: offTarget,
          key: 'exitAnimationIgnoreDefault',
          value: ignoreDefault,
        });
      }
      if (explicitExitDuration !== null || explicitDuration !== null) {
        stageStateManager.updateAnimationSettings({
          target: offTarget,
          key: 'exitDuration',
          value: Math.max(0, explicitExitDuration ?? explicitDuration!),
        });
      }
      resolvedExitPerformDuration = getExitDuration(offTarget, true);
    }
  }

  // 处理 transform 和 默认 transform
  let animationObj: AnimationFrame[];
  const frame = transformString ? parseTransformFrame(transformString) : null;
  if (frame) {
    applyTransform(frame);
  } else {
    applyDefaultTransform();
  }

  function applyTransform(frame: AnimationFrame) {
    animationObj = generateTransformAnimationObj('bg-main', frame, enterDuration, ease, !ignoreDefault);
    // 非遮罩切换时把一开始的 alpha 改为 0；遮罩过渡由 MaskTransitionFilter 驱动显隐
    if (!maskFile) {
      animationObj[0].alpha = 0;
    } else if (animationObj[0].alpha === undefined) {
      animationObj[0].alpha = 1;
    }
    const animationName = (Math.random() * 10).toString(16);
    WebGAL.animationManager.addAnimation(animationName, animationObj);
    duration = getAnimateDuration(animationName);
    stageStateManager.updateAnimationSettings({ target: 'bg-main', key: 'enterAnimationName', value: animationName });
  }

  function applyDefaultTransform() {
    // 应用默认的
    const frame = {};
    applyTransform(frame as AnimationFrame);
  }
  stageStateManager.updateAnimationSettings({
    target: 'bg-main',
    key: 'enterAnimationIgnoreDefault',
    value: ignoreDefault,
  });

  // 应用动画的优先级更高一点
  if (enterAnimation) {
    stageStateManager.updateAnimationSettings({ target: 'bg-main', key: 'enterAnimationName', value: enterAnimation });
    duration = getAnimateDuration(enterAnimation);
  }
  if (exitAnimation) {
    stageStateManager.updateAnimationSettings({ target: 'bg-main', key: 'exitAnimationName', value: exitAnimation });
    stageStateManager.updateAnimationSettings({
      target: 'bg-main',
      key: 'exitAnimationIgnoreDefault',
      value: ignoreDefault,
    });
    duration = getAnimateDuration(exitAnimation);
  }
  if (enterDuration >= 0) {
    stageStateManager.updateAnimationSettings({ target: 'bg-main', key: 'enterDuration', value: enterDuration });
  }
  if (exitDuration >= 0) {
    stageStateManager.updateAnimationSettings({ target: 'bg-main', key: 'exitDuration', value: exitDuration });
  }

  stageStateManager.setStage('bgName', sentence.content);

  /**
   * 入场动画
   *
   * 终态在演算期写入 effects，演出只负责视觉过渡，因此不需要任何延迟结算。
   * 与 setTransform 共用 `animation-bg-main` 演出名，同目标的动画冲突由演出去重统一裁决。
   */
  const isEntering = isUrlChanged && sentence.content !== '';
  const enterAnimationSetting = isEntering
    ? stageStateManager.getCalculationStageState().animationSettings.find((setting) => setting.target === 'bg-main')
    : undefined;
  const enterAnimationName = enterAnimationSetting?.enterAnimationName;
  const enterAnimationTimeline = enterAnimationName
    ? applyAnimationEndState(
        enterAnimationName,
        'bg-main',
        false,
        !(enterAnimationSetting?.enterAnimationIgnoreDefault ?? false),
      )
    : null;
  const enterAnimationDuration = enterAnimationName ? getAnimateDuration(enterAnimationName) : 0;
  const enterAnimationKey = 'bg-main-softin';

  const isExitingNow = isUrlChanged && sentence.content === '';
  return {
    performName: isEntering ? `animation-bg-main` : isExitingNow ? 'exit-bg-main' : `bg-main-${sentence.content}`,
    duration: isExitingNow && resolvedExitPerformDuration !== null ? resolvedExitPerformDuration : duration,
    isHoldOn: false,
    startFunction: () => {
      const pixiStage = WebGAL.gameplay.pixiStage;
      if (!enterAnimationTimeline || WebGAL.gameplay.skipAnimation || pixiStage?.hasStageTransitionSnapshot()) return;
      const baseAnim = generateTimelineObj(enterAnimationTimeline, 'bg-main', enterAnimationDuration);
      if (!maskFile) {
        pixiStage?.registerAnimation(baseAnim, enterAnimationKey, 'bg-main');
        return;
      }

      const container = pixiStage?.getStageObjByKey('bg-main')?.pixiContainer;
      if (!pixiStage || !container) {
        pixiStage?.registerAnimation(baseAnim, enterAnimationKey, 'bg-main');
        return;
      }

      const wrappedAnim = wrapAnimationWithMaskTransition({
        pixiStage,
        container,
        baseAnim,
        maskFile,
        maskInvert,
        maskFeather,
        duration: enterAnimationDuration || duration,
        ease,
      });

      pixiStage.registerAnimation(wrappedAnim, enterAnimationKey, 'bg-main');
    },
    stopFunction: () => {
      WebGAL.gameplay.pixiStage?.removeAnimation(enterAnimationKey);
    },
    blockingNext: () => false,
    blockingAuto: () => true,
  };
};
