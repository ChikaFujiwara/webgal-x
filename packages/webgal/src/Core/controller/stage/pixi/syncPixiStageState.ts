import type {
  IEffect,
  IFigureLayoutOptions,
  IFigurePosition,
  IStageState,
  ITransform,
} from '@/Core/Modules/stage/stageInterface';
import {
  FIGURE_KEYS,
  FIGURE_POSITIONS,
  figureStateKeyByPosition,
  normalizeFigureBounds,
} from '@/Core/Modules/stage/stageInterface';
import type { IResolvedStageCommitOptions } from '@/Core/Modules/stage/stageStateManager';
import { DEFAULT_BG_IN_DURATION, DEFAULT_BG_OUT_DURATION, DEFAULT_FIG_IN_DURATION } from '@/Core/constants';
import { WebGAL } from '@/Core/WebGAL';
import type { IStageObject } from '@/Core/controller/stage/pixi/PixiController';
import { getAnimateDuration, getExitAnimation } from '@/Core/Modules/animationFunctions';
import { logger } from '@/Core/util/logger';
import { setEbg } from '@/Core/gameScripts/changeBg/setEbg';
import { applyTransformToPixiContainer } from '@/Core/controller/stage/pixi/stageEffectTransform';
import { prefetchCurrentSceneByProgress } from '@/Core/util/prefetcher/progressPrefetcher';
import { getCharacterIdentity } from '@/Core/controller/stage/pixi/characterFigure';
import { characterResource, resourceKey } from './assets/resourceTypes';
import { prepareFigureDiff } from './prepareFigureDiff';
import { computeFigureLayout, applyFigureLayout } from './figureLayout';
import { resolveMaskEasing } from './animations/maskTransition';
import * as PIXI from 'pixi.js';
import * as popmotion from 'popmotion';

interface ISyncFigureSlotPayload {
  key: string;
  sourceUrl: string;
  position: IFigurePosition;
  /** 自由立绘像素坐标与缩放模式，与基准位置一样只在创建/重建时落地 */
  layout?: IFigureLayoutOptions;
  /** Live2D 自定义绘制范围，与位置一样只在创建时落地 */
  bounds?: [number, number, number, number];
  skipAnimation: boolean;
}

/**
 * 立绘对象的身份：图片地址、基准位置、像素布局、Live2D 绘制范围。
 *
 * 这几者都只在创建舞台对象时落地（基准位置/像素布局写进 setBaseX/setBaseY，绘制范围写进模型的 pivot 与遮罩），
 * 事后没有就地修改的通路。所以身份一变就必须关掉旧立绘再开新的，否则改动会被静默吞掉。
 * 其余参数（zIndex、blendMode、动作、表情、皮肤、眨眼、注视）都有各自的更新通路，不属于身份。
 */
function getFigureIdentity({ sourceUrl, position, layout, bounds }: ISyncFigureSlotPayload): string {
  return JSON.stringify([
    sourceUrl,
    position,
    layout?.left ?? null,
    layout?.top ?? null,
    layout?.fitMode ?? 'contain',
    normalizeFigureBounds(bounds),
  ]);
}

/**
 * 取入场过渡时长。
 *
 * 入场动画本身由 changeBg/changeFigure 作为演出产出，这里只需要时长来同步其他视觉元素。
 */
function getEnterDuration(stageState: IStageState, target: string, isBg: boolean): number {
  const animationSettings = stageState.animationSettings.find((setting) => setting.target === target);
  if (animationSettings?.enterAnimationName) {
    return getAnimateDuration(animationSettings.enterAnimationName);
  }
  return animationSettings?.enterDuration ?? (isBg ? DEFAULT_BG_IN_DURATION : DEFAULT_FIG_IN_DURATION);
}

export function syncPixiStageState(stageState: IStageState, options: IResolvedStageCommitOptions) {
  const effectiveSkipAnimation =
    options.skipAnimation || (WebGAL.gameplay.pixiStage?.hasStageTransitionSnapshot() ?? false);
  if (options.syncPixiStage) {
    syncBg(stageState, effectiveSkipAnimation);
    try {
      syncFigures(stageState, effectiveSkipAnimation);
    } finally {
      WebGAL.figureDiffManager.clear();
      WebGAL.figureMoveManager.clear();
    }
    syncLive2d(stageState);
    syncFigureMetaData(stageState);
    prefetchCurrentSceneByProgress();
  }
  if (options.applyPixiEffects) {
    applyStageEffects(stageState.effects);
  }
}

export function applyStageEffects(effects: IEffect[]) {
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage) return;
  const stageObjects = pixiStage.getAllStageObj();
  const lockedStageTargets = pixiStage.getAllLockedObject();
  for (const stageObj of stageObjects) {
    const key = stageObj.key;
    if (lockedStageTargets.includes(key)) continue;
    const effect = effects.find((effect) => effect.target === key);
    const container = stageObj.pixiContainer;
    if (!container) continue;
    applyTransformToPixiContainer(container, effect?.transform);
  }
  pixiStage.requestRender();
}

export function applyStageEffectToTarget(target: string, transform: ITransform | undefined) {
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage) return;
  if (pixiStage.getAllLockedObject().includes(target)) return;

  const container = pixiStage.getStageObjByKey(target)?.pixiContainer;
  if (!container) return;

  applyTransformToPixiContainer(container, transform);
  pixiStage.requestRender();
}

function syncBg(stageState: IStageState, skipAnimation: boolean) {
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage) return;
  const thisBgKey = 'bg-main';
  const bgName = stageState.bgName;
  const currentBg = pixiStage.getStageObjByKey(thisBgKey);

  if (bgName !== '') {
    if (currentBg?.sourceUrl === bgName) return;
    if (currentBg) {
      removeBg(currentBg, skipAnimation);
    }
    const isSkipAnimation = skipAnimation || WebGAL.gameplay.skipAnimation;
    const enterDuration = isSkipAnimation ? 0 : getEnterDuration(stageState, thisBgKey, true);
    pixiStage.setNextBgBackdropDuration(enterDuration);
    addBg(thisBgKey, bgName);
    logger.debug('重设背景');
    setEbg(bgName, enterDuration);
    return;
  }

  if (!currentBg) return;
  const exitDuration = removeBg(currentBg, skipAnimation);
  pixiStage.clearBgBackdrop(exitDuration);
  setEbg(bgName, exitDuration, 'cubic-bezier(0.5, 0, 0.75, 0)');
}

function syncFigures(stageState: IStageState, skipAnimation: boolean) {
  const getBounds = (key: string) => stageState.live2dMotion.find((motion) => motion.target === key)?.overrideBounds;

  for (const position of FIGURE_POSITIONS) {
    const key = `fig-${position}`;
    syncFigureSlot({
      key,
      sourceUrl: stageState[figureStateKeyByPosition[position]],
      position,
      bounds: getBounds(key),
      skipAnimation,
    });
  }

  for (const fig of stageState.freeFigure) {
    const layout: IFigureLayoutOptions | undefined =
      fig.left !== undefined || fig.top !== undefined || fig.fitMode !== undefined
        ? {
            ...(fig.left !== undefined ? { left: fig.left } : {}),
            ...(fig.top !== undefined ? { top: fig.top } : {}),
            ...(fig.fitMode !== undefined ? { fitMode: fig.fitMode } : {}),
          }
        : undefined;
    syncFigureSlot({
      key: fig.key,
      sourceUrl: fig.name,
      position: fig.basePosition,
      layout,
      bounds: getBounds(fig.key),
      skipAnimation,
    });
  }

  const currentFigures = WebGAL.gameplay.pixiStage?.getFigureObjects();
  if (!currentFigures) return;
  const freeFigureKeys = new Set(stageState.freeFigure.map((fig) => fig.key));
  for (const existFigure of [...currentFigures]) {
    if (
      existFigure.sourceType === 'character' ||
      FIGURE_KEYS.includes(existFigure.key) ||
      existFigure.key.endsWith('-off')
    ) {
      continue;
    }
    if (!freeFigureKeys.has(existFigure.key)) {
      removeFig(existFigure, `${existFigure.key}-softin`, skipAnimation);
    }
  }

  syncCharacterFigures(stageState, skipAnimation);
}

function syncCharacterFigures(stageState: IStageState, skipAnimation: boolean) {
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage) return;

  const characters = stageState.characterFigures ?? [];
  const activeCharacterKeys = new Set(characters.map((entry) => entry.key));

  for (const entry of characters) {
    const currentFigure = pixiStage.getStageObjByKey(entry.key);
    const identity = getCharacterIdentity(entry);
    if (!currentFigure || currentFigure.sourceType !== 'character' || currentFigure.characterIdentity !== identity) {
      if (currentFigure) removeFig(currentFigure, `${entry.key}-softin`, skipAnimation);
      pixiStage.addCharacterFigure(entry.key, entry);
    } else if (currentFigure.characterResourceKey !== resourceKey(characterResource(entry.name, entry))) {
      pixiStage.updateCharacterFigure(entry.key, entry);
    }
  }

  for (const existFigure of [...pixiStage.getFigureObjects()]) {
    if (
      existFigure.sourceType === 'character' &&
      !existFigure.key.endsWith('-off') &&
      !activeCharacterKeys.has(existFigure.key)
    ) {
      removeFig(existFigure, `${existFigure.key}-softin`, skipAnimation);
    }
  }
}

function syncFigureSlot(payload: ISyncFigureSlotPayload) {
  const { key, sourceUrl, position, layout, skipAnimation } = payload;
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage) return;
  const softInAniKey = `${key}-softin`;
  const currentFigure = pixiStage.getStageObjByKey(key);

  // 旧存档中可能没有新增位置的字段，这里同时容错 undefined
  if (sourceUrl) {
    const identity = getFigureIdentity(payload);
    if (currentFigure?.figureIdentity === identity) return;
    const moveMark = currentFigure ? WebGAL.figureMoveManager.consume(key) : undefined;
    if (
      moveMark &&
      currentFigure &&
      currentFigure.sourceUrl === sourceUrl &&
      (currentFigure.sourceType === 'img' || currentFigure.sourceType === 'gif') &&
      currentFigure.pixiContainer
    ) {
      const container = currentFigure.pixiContainer;
      const sprite = container.children?.[0] as PIXI.Sprite | undefined;
      if (sprite && sprite.texture?.valid) {
        currentFigure.figureIdentity = identity;
        const targetMetrics = computeFigureLayout(
          sprite.texture.width,
          sprite.texture.height,
          position,
          pixiStage.stageWidth,
          pixiStage.stageHeight,
          layout,
        );
        const moveAnimKey = `${key}-move`;
        pixiStage.removeAnimation(moveAnimKey);
        if (skipAnimation || WebGAL.gameplay.skipAnimation || moveMark.duration <= 0) {
          applyFigureLayout(
            container,
            sprite,
            sprite.texture,
            position,
            pixiStage.stageWidth,
            pixiStage.stageHeight,
            layout,
          );
          pixiStage.requestRender();
          return;
        }
        const fromBaseX = container.getBaseX();
        const fromBaseY = container.getBaseY();
        const fromScaleX = sprite.scale.x;
        const fromScaleY = sprite.scale.y;
        const easeFn = resolveMaskEasing(moveMark.ease);
        let tween: ReturnType<typeof popmotion.animate> | null = null;
        let stopped = false;
        const stopTween = () => {
          stopped = true;
          if (tween) {
            tween.stop();
            tween = null;
          }
        };
        pixiStage.registerAnimation(
          {
            setStartState: () => {
              tween = popmotion.animate({
                from: 0,
                to: 1,
                duration: moveMark.duration,
                ease: easeFn,
                onUpdate: (t) => {
                  if (stopped) return;
                  container.setBaseX(fromBaseX + (targetMetrics.baseX - fromBaseX) * t);
                  container.setBaseY(fromBaseY + (targetMetrics.baseY - fromBaseY) * t);
                  sprite.scale.set(
                    fromScaleX + (targetMetrics.targetScale - fromScaleX) * t,
                    fromScaleY + (targetMetrics.targetScale - fromScaleY) * t,
                  );
                  pixiStage.requestRender();
                },
              });
            },
            setEndState: () => {
              stopTween();
              applyFigureLayout(
                container,
                sprite,
                sprite.texture,
                position,
                pixiStage.stageWidth,
                pixiStage.stageHeight,
                layout,
              );
              pixiStage.requestRender();
            },
            tickerFunc: () => {},
            forceStopWithoutSetEndState: () => {
              stopTween();
            },
          },
          moveAnimKey,
          key,
        );
        return;
      }
    }
    const sameGeometry =
      currentFigure?.figureIdentity === getFigureIdentity({ ...payload, sourceUrl: currentFigure?.sourceUrl ?? '' });
    const diffMark = currentFigure
      ? WebGAL.figureDiffManager.consume(key, currentFigure.sourceUrl, sourceUrl)
      : undefined;
    const canTryDiff =
      !!currentFigure &&
      !!diffMark &&
      (diffMark.mode === 'replace' ? currentFigure.sourceType === 'img' : sameGeometry);
    const diffResult =
      canTryDiff && !skipAnimation ? prepareFigureDiff(currentFigure, sourceUrl, position, diffMark, layout) : undefined;
    if (currentFigure && diffResult?.handled) {
      currentFigure.figureIdentity = identity;
      if (diffResult.animation) {
        pixiStage.registerAnimation(diffResult.animation, softInAniKey, key);
      }
      return;
    }
    // 差分是同一立绘，未能混合时新对象也要接替旧对象的遮挡顺序，而不是排到同层末尾。
    const diffIndex =
      diffMark?.preserveOrder && sameGeometry && currentFigure?.pixiContainer
        ? pixiStage.figureContainer.getChildIndex(currentFigure.pixiContainer)
        : -1;
    if (currentFigure) {
      removeFig(currentFigure, softInAniKey, skipAnimation);
    }
    // 入场动画由 changeFigure / changeFigureDiff 作为演出产出，这里只负责创建舞台对象
    addFigure(key, sourceUrl, position, layout);
    // 舞台对象是同步入表的，这里记下它是按哪份身份创建的，供下次同步比对
    const newFigure = pixiStage.getStageObjByKey(key);
    if (newFigure) {
      newFigure.figureIdentity = identity;
      if (diffIndex >= 0 && newFigure.pixiContainer)
        pixiStage.figureContainer.addChildAt(newFigure.pixiContainer, diffIndex);
    }
    logger.debug(`${key} 立绘已重设`);
    return;
  }

  if (currentFigure && currentFigure.sourceType !== 'character') {
    removeFig(currentFigure, softInAniKey, skipAnimation);
  }
}

function syncLive2d(stageState: IStageState) {
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage) return;
  for (const motion of stageState.live2dMotion) {
    if (motion.skin) {
      pixiStage.changeSpineSkinByKey(motion.target, motion.skin);
    }
    pixiStage.changeModelMotionByKey(motion.target, motion.motion);
  }
  for (const expression of stageState.live2dExpression) {
    pixiStage.changeModelExpressionByKey(expression.target, expression.expression);
  }
  for (const blink of stageState.live2dBlink) {
    pixiStage.changeModelBlinkByKey(blink.target, blink.blink);
  }
  for (const focus of stageState.live2dFocus) {
    pixiStage.changeModelFocusByKey(focus.target, focus.focus);
  }
}

function syncFigureMetaData(stageState: IStageState) {
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage) return;
  for (const animation of stageState.figureAssociatedAnimation) {
    const object = pixiStage.getStageObjByKey(animation.targetId);
    if (!object || object.isExiting) continue;
    for (const url of [...Object.values(animation.mouthAnimation), ...Object.values(animation.blinkAnimation)]) {
      if (url && !url.endsWith('/')) pixiStage.loadStageAsset(object.uuid, () => undefined, { url, kind: 'texture' });
    }
  }
  Object.entries(stageState.figureMetaData).forEach(([key, value]) => {
    const figureObject = pixiStage.getStageObjByKey(key);
    if (figureObject && !figureObject.isExiting && figureObject.pixiContainer) {
      if (value.zIndex !== undefined) {
        figureObject.pixiContainer.zIndex = value.zIndex;
      }
      if (value.blendMode !== undefined) {
        figureObject.pixiContainer.blendMode = value.blendMode;
      }
    }
  });
}

function removeBg(bgObject: IStageObject, skipAnimation: boolean): number {
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage) return DEFAULT_BG_OUT_DURATION;
  pixiStage.removeAnimation('bg-main-softin');
  if (skipAnimation || WebGAL.gameplay.skipAnimation) {
    pixiStage.removeStageObjectByKey(bgObject.key);
    return 0;
  }
  const oldBgKey = bgObject.key;
  bgObject.key = 'bg-main-off' + String(new Date().getTime());
  const bgKey = bgObject.key;
  const bgAniKey = bgObject.key + '-softoff';
  pixiStage.removeStageObjectByKey(oldBgKey);
  const { duration, animation } = getExitAnimation('bg-main-off', true, bgKey);
  pixiStage.registerAnimation(animation, bgAniKey, bgKey);
  // 保留退出对象直到退场时长结束；同步销毁会让退场动画不可见。
  setTimeout(() => {
    pixiStage.removeAnimation(bgAniKey);
    pixiStage.removeStageObjectByKey(bgKey);
  }, duration);
  return duration;
}

function removeFig(figObj: IStageObject, enterTikerKey: string, skipAnimation: boolean) {
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage) return;
  // 只有真正决定让它退场时才打标记，标记与下面的改名同属一步，不会留给复用中的立绘
  figObj.isExiting = true;
  pixiStage.removeAnimation(enterTikerKey);
  if (skipAnimation || WebGAL.gameplay.skipAnimation) {
    logger.debug('快速模式，立刻关闭立绘');
    pixiStage.removeStageObjectByKey(figObj.key);
    return;
  }
  const oldFigKey = figObj.key;
  const figLeaveAniKey = oldFigKey + '-off';
  figObj.key = oldFigKey + String(new Date().getTime()) + '-off';
  const figKey = figObj.key;
  pixiStage.removeStageObjectByKey(oldFigKey);
  const leaveKey = figKey + '-softoff';
  // 退出对象的 key 带时间戳，永远不在 effects 白名单里，因此与背景一样走普通动画通道即可
  const { duration, animation } = getExitAnimation(figLeaveAniKey, false, figKey);
  pixiStage.registerAnimation(animation, leaveKey, figKey);
  // 保留退出对象直到退场时长结束；同步销毁会让退场动画不可见。
  setTimeout(() => {
    pixiStage.removeAnimation(leaveKey);
    pixiStage.removeStageObjectByKey(figKey);
  }, duration);
}

function addBg(key: string, url: string) {
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage) return;
  if (['mp4', 'webm', 'mkv'].some((e) => url.toLocaleLowerCase().endsWith(e))) {
    pixiStage.addVideoBg(key, url);
  } else if (url.toLocaleLowerCase().endsWith('.skel')) {
    pixiStage.addSpineBg(key, url);
  } else {
    pixiStage.addBg(key, url);
  }
}

function addFigure(key: string, url: string, position: IFigurePosition, layout?: IFigureLayoutOptions) {
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage) return;
  const baseUrl = window.location.origin;
  const urlObject = new URL(url, baseUrl);
  const figureType = urlObject.searchParams.get('type') as 'image' | 'live2D' | 'spine' | null;
  if (url.endsWith('.json')) {
    pixiStage.addLive2dFigure(key, url, position);
  } else if (url.endsWith('.skel') || figureType === 'spine') {
    pixiStage.addSpineFigure(key, url, position);
  } else {
    pixiStage.addFigure(key, url, position, layout);
  }
}
