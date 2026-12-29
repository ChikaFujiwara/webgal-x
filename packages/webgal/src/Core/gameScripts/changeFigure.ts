import { ISentence } from '@/Core/controller/scene/sceneInterface';
import { IPerform } from '@/Core/Modules/perform/performInterface';
import cloneDeep from 'lodash/cloneDeep';
import isEqual from 'lodash/isEqual';
import {
  getBooleanArgByKey,
  getFigurePositionFromArgs,
  getNumberArgByKey,
  getStringArgByKey,
} from '@/Core/util/getSentenceArg';
import {
  baseTransform,
  figureStateKeyByPosition,
  IFigureFitMode,
  IFreeFigure,
  ITransform,
  normalizeFigureBounds,
} from '@/Core/Modules/stage/stageInterface';
import { AnimationFrame } from '@/Core/Modules/animations';
import { generateTransformAnimationObj } from '@/Core/controller/stage/pixi/animations/generateTransformAnimationObj';
import { generateTimelineObj } from '@/Core/controller/stage/pixi/animations/timeline';
import { logger } from '@/Core/util/logger';
import { applyAnimationEndState, getAnimateDuration, getExitDuration } from '@/Core/Modules/animationFunctions';
import { WebGAL } from '@/Core/WebGAL';
import { baseBlinkParam, baseFocusParam, BlinkParam, FocusParam } from '@/Core/live2DCore';
import { DEFAULT_FIG_IN_DURATION, DEFAULT_FIG_OUT_DURATION, WEBGAL_NONE } from '../constants';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { stageResource } from '@/Core/controller/stage/pixi/assets/resourceTypes';
import { wrapAnimationWithMaskTransition } from '@/Core/controller/stage/pixi/animations/maskTransition';
import { parseTransformFrame } from './parseTransformFrame';
import { setFigureAssociatedAnimation } from './figureAssociatedAnimation';
/**
 * 更改立绘
 * @param sentence 语句
 */
// eslint-disable-next-line complexity
export function changeFigure(sentence: ISentence): IPerform {
  // 语句内容
  let content = sentence.content;
  if (content === WEBGAL_NONE) {
    content = '';
  }
  if (getBooleanArgByKey(sentence, 'clear')) {
    content = '';
  }

  // id 与 自由立绘
  let key = getStringArgByKey(sentence, 'id') ?? '';
  const isFreeFigure = key ? true : false;

  // 像素坐标定位与原尺寸模式（仅对自由立绘 -id= 生效）
  const argPos = getFigurePositionFromArgs(sentence);
  const keepPos = getBooleanArgByKey(sentence, 'keepPos') ?? false;
  const argX = getNumberArgByKey(sentence, 'x');
  const argY = getNumberArgByKey(sentence, 'y');
  const noScaleArg = getBooleanArgByKey(sentence, 'noScale');

  const currentState = stageStateManager.getCalculationStageState();
  const figWithKey = key !== '' ? currentState.freeFigure.find((e) => e.key === key) : undefined;

  // 根据参数设置指定位置（-keepPos 时保留原自由立绘的基准位置与像素坐标）
  const pos = argPos || (isFreeFigure && keepPos && figWithKey ? figWithKey.basePosition : 'center');
  const id = key ? key : `fig-${pos}`;
  const effectiveLeft = isFreeFigure ? (argX !== null ? argX : keepPos ? figWithKey?.left : undefined) : undefined;
  const effectiveTop = isFreeFigure ? (argY !== null ? argY : keepPos ? figWithKey?.top : undefined) : undefined;
  const effectiveFitMode: IFigureFitMode | undefined = isFreeFigure
    ? noScaleArg !== null
      ? noScaleArg
        ? 'none'
        : undefined
      : keepPos
      ? figWithKey?.fitMode
      : undefined
    : undefined;

  // live2d 或 spine 相关
  let motion = getStringArgByKey(sentence, 'motion') ?? '';
  const skin = getStringArgByKey(sentence, 'skin') ?? '';
  let expression = getStringArgByKey(sentence, 'expression') ?? '';
  const boundsFromArgs = getStringArgByKey(sentence, 'bounds') ?? '';
  let bounds = getOverrideBoundsArr(boundsFromArgs);

  let blink: BlinkParam | null = null;
  const blinkFromArgs = getStringArgByKey(sentence, 'blink');
  if (blinkFromArgs) {
    try {
      blink = JSON.parse(blinkFromArgs) as BlinkParam;
    } catch (error) {
      logger.error('Failed to parse blink parameter:', error);
    }
  }

  let focus: FocusParam | null = null;
  const focusFromArgs = getStringArgByKey(sentence, 'focus');
  if (focusFromArgs) {
    try {
      focus = JSON.parse(focusFromArgs) as FocusParam;
    } catch (error) {
      logger.error('Failed to parse focus parameter:', error);
    }
  }

  // 其他参数
  const transformString = getStringArgByKey(sentence, 'transform');
  const ease = getStringArgByKey(sentence, 'ease') ?? '';
  const explicitDuration = getNumberArgByKey(sentence, 'duration');
  const explicitExitDuration = getNumberArgByKey(sentence, 'exitDuration');
  let duration = explicitDuration ?? DEFAULT_FIG_IN_DURATION;
  const enterAnimation = getStringArgByKey(sentence, 'enter');
  const exitAnimation = getStringArgByKey(sentence, 'exit');
  const maskFile = getStringArgByKey(sentence, 'mask') ?? '';
  const maskInvert = getBooleanArgByKey(sentence, 'maskInvert') ?? false;
  const maskFeather = getNumberArgByKey(sentence, 'maskFeather') ?? 0.12;
  const moveMode = getBooleanArgByKey(sentence, 'move') ?? false;
  let zIndex = getNumberArgByKey(sentence, 'zIndex') ?? -1;
  let blendMode = getStringArgByKey(sentence, 'blendMode');
  const enterDuration = getNumberArgByKey(sentence, 'enterDuration') ?? duration;
  duration = enterDuration;
  const exitDuration = explicitExitDuration ?? DEFAULT_FIG_OUT_DURATION;
  const ignoreDefault = getBooleanArgByKey(sentence, 'ignoreDefault') ?? false;

  // 图片立绘的口型、眨眼差分
  setFigureAssociatedAnimation(sentence, id);

  /**
   * 立绘的身份：图片地址、基准位置、Live2D 绘制范围。
   *
   * 这三者只在创建舞台对象时落地，事后无法就地修改，所以身份一变就是「关掉旧立绘、开一个新的」，
   * 判定口径与 syncFigureSlot 保持一致。位置立绘的位置已经编码在 key 里，无需再比。
   * 未写 -bounds 的语句沿用旧绘制范围，不算身份变化。
   */
  const currentBounds = currentState.live2dMotion.find((e) => e.target === id)?.overrideBounds;
  const isBoundsChanged =
    !!boundsFromArgs && !isEqual(normalizeFigureBounds(bounds), normalizeFigureBounds(currentBounds));
  let isIdentityChanged = true;
  let oldUrl = '';
  if (key !== '') {
    oldUrl = figWithKey?.name ?? '';
    if (
      (!figWithKey && content === '') ||
      (figWithKey &&
        figWithKey.name === content &&
        figWithKey.basePosition === pos &&
        figWithKey.left === effectiveLeft &&
        figWithKey.top === effectiveTop &&
        (figWithKey.fitMode ?? 'contain') === (effectiveFitMode ?? 'contain') &&
        !isBoundsChanged)
    ) {
      isIdentityChanged = false;
    }
  } else {
    oldUrl = currentState[figureStateKeyByPosition[pos]];
    if (oldUrl === content && !isBoundsChanged) {
      isIdentityChanged = false;
    }
  }
  const chainedMark = WebGAL.figureDiffManager.peek(id);
  const oldEffect = currentState.effects.find((e) => e.target === id)?.transform;
  const oldAnimSetting = currentState.animationSettings.find((a) => a.target === id);
  const crossDissolveSourceUrl = chainedMark?.sourceUrl ?? oldUrl;
  const canCrossDissolveCandidate =
    isIdentityChanged &&
    content !== '' &&
    !isBoundsChanged &&
    !enterAnimation &&
    !maskFile &&
    !oldAnimSetting?.exitAnimationName &&
    isStaticImageUrl(crossDissolveSourceUrl) &&
    isStaticImageUrl(content);
  // In-place smooth move for same-image free figure when `-move` is specified
  if (isFreeFigure && moveMode && figWithKey && content !== '' && content === figWithKey.name && !isBoundsChanged) {
    const movedFigure: IFreeFigure = {
      key,
      name: content,
      basePosition: pos,
      ...(effectiveLeft !== undefined ? { left: effectiveLeft } : {}),
      ...(effectiveTop !== undefined ? { top: effectiveTop } : {}),
      ...(effectiveFitMode !== undefined ? { fitMode: effectiveFitMode } : {}),
    };
    const moveDuration = Math.max(0, enterDuration);
    stageStateManager.setFreeFigureByKey(movedFigure);
    if (zIndex >= 0) {
      stageStateManager.setFigureMetaData([key, 'zIndex', zIndex, false]);
    }
    if (blendMode) {
      stageStateManager.setFigureMetaData([key, 'blendMode', blendMode, false]);
    }
    WebGAL.figureMoveManager.mark(id, { duration: moveDuration, ease: ease || 'easeOut' });
    const moveAnimKey = `${id}-move`;
    return {
      performName: `animation-${id}#move`,
      duration: moveDuration,
      isHoldOn: false,
      startFunction: () => {},
      stopFunction: () => {
        WebGAL.gameplay.pixiStage?.removeAnimation(moveAnimKey);
      },
      blockingNext: () => false,
      blockingAuto: () => true,
    };
  }

  /**
   * 处理 Effects
   *
   * 旧立绘的退场由提交阶段（syncFigureSlot）负责，这里只清演算状态，不碰舞台对象。
   */
  let resolvedExitPerformDuration: number | null = null;
  if (isIdentityChanged) {
    // 必须先卸载旧的动画演出：它的 stopFunction 会写回终态，晚于清空 effects 会把旧变换复活
    WebGAL.gameplay.performController.unmountPerform(`animation-${id}`, true);
    stageStateManager.removeEffectByTargetId(id);
    stageStateManager.removeAnimationSettingsByTarget(id);
    if (content === '') {
      const offTarget = `${id}-off`;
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
      resolvedExitPerformDuration = getExitDuration(offTarget);
    }
  }
  const setAnimationNames = (key: string, sentence: ISentence) => {
    // 如果立绘被关闭了，那么就不用设置了
    if (content === '') {
      return;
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
      animationObj = generateTransformAnimationObj(key, frame, duration, ease, !ignoreDefault);
      // 因为是切换，非遮罩切换把一开始的 alpha 改为 0；遮罩过渡由 MaskTransitionFilter 驱动显隐
      if (!maskFile) {
        animationObj[0].alpha = 0;
      } else if (animationObj[0].alpha === undefined) {
        animationObj[0].alpha = 1;
      }
      const animationName = (Math.random() * 10).toString(16);
      WebGAL.animationManager.addAnimation(animationName, animationObj);
      duration = getAnimateDuration(animationName);
      stageStateManager.updateAnimationSettings({ target: key, key: 'enterAnimationName', value: animationName });
    }

    function applyDefaultTransform() {
      // 应用默认的
      const frame = {};
      applyTransform(frame as AnimationFrame);
    }
    stageStateManager.updateAnimationSettings({
      target: key,
      key: 'enterAnimationIgnoreDefault',
      value: ignoreDefault,
    });

    if (enterAnimation) {
      stageStateManager.updateAnimationSettings({ target: key, key: 'enterAnimationName', value: enterAnimation });
      duration = getAnimateDuration(enterAnimation);
    }
    if (exitAnimation) {
      stageStateManager.updateAnimationSettings({ target: key, key: 'exitAnimationName', value: exitAnimation });
      stageStateManager.updateAnimationSettings({
        target: key,
        key: 'exitAnimationIgnoreDefault',
        value: ignoreDefault,
      });
      duration = getAnimateDuration(exitAnimation);
    }
    if (enterDuration >= 0) {
      stageStateManager.updateAnimationSettings({ target: key, key: 'enterDuration', value: enterDuration });
    }
    if (exitDuration >= 0) {
      stageStateManager.updateAnimationSettings({ target: key, key: 'exitDuration', value: exitDuration });
    }
  };

  function postFigureStateSet() {
    if (isIdentityChanged) {
      // 当身份发生变化时，即发生新立绘替换
      // 应当赋予一些参数以默认值，防止从旧立绘的状态获取数据
      bounds = normalizeFigureBounds(bounds);
      blink = blink ?? cloneDeep(baseBlinkParam);
      focus = focus ?? cloneDeep(baseFocusParam);
      zIndex = Math.max(zIndex, 0);
      blendMode = blendMode ?? 'normal';
      stageStateManager.setLive2dMotion({ target: key, motion, skin, overrideBounds: bounds });
      stageStateManager.setLive2dExpression({ target: key, expression });
      stageStateManager.setLive2dBlink({ target: key, blink });
      stageStateManager.setLive2dFocus({ target: key, focus });
      stageStateManager.setFigureMetaData([key, 'zIndex', zIndex, false]);
      stageStateManager.setFigureMetaData([key, 'blendMode', blendMode, false]);
    } else {
      // 当身份没有发生变化时，即没有新立绘替换
      // 应当保留旧立绘的状态，仅在需要时更新
      if (motion || skin || bounds) {
        stageStateManager.setLive2dMotion({ target: key, motion, skin, overrideBounds: bounds });
      }
      if (expression) {
        stageStateManager.setLive2dExpression({ target: key, expression });
      }
      if (blink) {
        stageStateManager.setLive2dBlink({ target: key, blink });
      }
      if (focus) {
        stageStateManager.setLive2dFocus({ target: key, focus });
      }
      if (zIndex >= 0) {
        stageStateManager.setFigureMetaData([key, 'zIndex', zIndex, false]);
      }
      if (blendMode) {
        stageStateManager.setFigureMetaData([key, 'blendMode', blendMode, false]);
      }
    }
  }

  if (content !== '') {
    stageStateManager.removeCharacterFigureByKey(id);
  }

  if (isFreeFigure) {
    /**
     * 下面的代码是设置自由立绘的
     */
    const freeFigureItem: IFreeFigure = {
      key,
      name: content,
      basePosition: pos,
      ...(effectiveLeft !== undefined ? { left: effectiveLeft } : {}),
      ...(effectiveTop !== undefined ? { top: effectiveTop } : {}),
      ...(effectiveFitMode !== undefined ? { fitMode: effectiveFitMode } : {}),
    };
    setAnimationNames(key, sentence);
    postFigureStateSet();
    stageStateManager.setFreeFigureByKey(freeFigureItem);
  } else {
    /**
     * 下面的代码是设置与位置关联的立绘的
     */
    key = `fig-${pos}`;
    setAnimationNames(key, sentence);
    postFigureStateSet();
    stageStateManager.setStage(figureStateKeyByPosition[pos], content);
  }

  /**
   * 入场动画
   *
   * 终态在演算期写入 effects，演出只负责视觉过渡，因此不需要任何延迟结算。
   * 与 setTransform 共用 `animation-${key}` 演出名，同目标的动画冲突由演出去重统一裁决。
   */
  const isEntering = isIdentityChanged && content !== '';
  const enterAnimationSetting = isEntering
    ? stageStateManager.getCalculationStageState().animationSettings.find((setting) => setting.target === key)
    : undefined;
  const enterAnimationName = enterAnimationSetting?.enterAnimationName;
  const enterAnimationTimeline = enterAnimationName
    ? applyAnimationEndState(
        enterAnimationName,
        key,
        false,
        !(enterAnimationSetting?.enterAnimationIgnoreDefault ?? false),
      )
    : null;
  const enterAnimationDuration = enterAnimationName ? getAnimateDuration(enterAnimationName) : 0;
  const enterAnimationKey = `${key}-softin`;

  if (canCrossDissolveCandidate) {
    const newEffect = stageStateManager.getCalculationStageState().effects.find((e) => e.target === key)?.transform;
    if (hasSameContainerFilters(oldEffect, newEffect)) {
      WebGAL.figureDiffManager.mark(key, {
        sourceUrl: crossDissolveSourceUrl,
        targetUrl: content,
        mode: 'replace',
        duration: enterDuration,
        ease,
        oldAlpha: chainedMark?.oldAlpha ?? oldEffect?.alpha,
        newAlpha: newEffect?.alpha,
        preserveOrder: false,
      });
    }
  }

  const isExitingNow = isIdentityChanged && content === '';
  return {
    performName: isEntering ? `animation-${key}` : isExitingNow ? `exit-${key}` : `enter-${key}`,
    duration: isExitingNow && resolvedExitPerformDuration !== null ? resolvedExitPerformDuration : duration,
    isHoldOn: false,
    startFunction: () => {
      const stage = WebGAL.gameplay.pixiStage;
      if (
        !enterAnimationTimeline ||
        enterAnimationDuration <= 0 ||
        WebGAL.gameplay.skipAnimation ||
        stage?.hasStageTransitionSnapshot() ||
        stage?.hasAnimation(enterAnimationKey)
      ) {
        return;
      }
      const animationObject = generateTimelineObj(enterAnimationTimeline, key, enterAnimationDuration);
      if (!maskFile) {
        stage?.registerAnimation(animationObject, enterAnimationKey, key);
        return;
      }
      const container = stage?.getStageObjByKey(key)?.pixiContainer;
      if (!stage || !container) {
        stage?.registerAnimation(animationObject, enterAnimationKey, key);
        return;
      }
      const wrappedAnim = wrapAnimationWithMaskTransition({
        pixiStage: stage,
        container,
        baseAnim: animationObject,
        maskFile,
        maskInvert,
        maskFeather,
        duration: enterAnimationDuration || duration,
        ease,
      });
      stage.registerAnimation(wrappedAnim, enterAnimationKey, key);
    },
    stopFunction: () => {
      WebGAL.gameplay.pixiStage?.removeAnimation(enterAnimationKey);
    },
    blockingNext: () => false,
    blockingAuto: () => true,
  };
}

function getOverrideBoundsArr(raw: string): undefined | [number, number, number, number] {
  const parseOverrideBoundsResult = raw.split(',').map((e) => Number(e));
  let isPass = true;
  parseOverrideBoundsResult.forEach((e) => {
    if (isNaN(e)) {
      isPass = false;
    }
  });
  isPass = isPass && parseOverrideBoundsResult.length === 4;
  if (isPass) return parseOverrideBoundsResult as [number, number, number, number];
  else return undefined;
}

const NON_FILTER_TRANSFORM_KEYS = new Set(['alpha', 'scale', 'position', 'rotation']);

function isStaticImageUrl(url: string): boolean {
  if (!url || url === WEBGAL_NONE) return false;
  if (stageResource(url).kind !== 'texture') return false;
  return !url.split(/[?#]/)[0].toLowerCase().endsWith('.gif');
}

function hasSameContainerFilters(oldTransform?: ITransform, newTransform?: ITransform): boolean {
  for (const key of Object.keys(baseTransform) as Array<keyof ITransform>) {
    if (NON_FILTER_TRANSFORM_KEYS.has(key)) continue;
    if ((oldTransform?.[key] ?? baseTransform[key]) !== (newTransform?.[key] ?? baseTransform[key])) {
      return false;
    }
  }
  return true;
}
