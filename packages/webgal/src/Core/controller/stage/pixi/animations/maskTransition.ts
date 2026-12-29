import * as PIXI from 'pixi.js';
import * as popmotion from 'popmotion';
import type PixiStage from '@/Core/controller/stage/pixi/PixiController';
import type { IAnimationObject } from '@/Core/controller/stage/pixi/PixiController';
import { MaskTransitionFilter } from '@/Core/controller/stage/pixi/shaders/MaskTransitionFilter';

export function resolveMaskEasing(easeName?: string): popmotion.Easing {
  switch ((easeName ?? '').trim()) {
    case 'easeIn':
      return popmotion.easeIn;
    case 'easeOut':
      return popmotion.easeOut;
    case 'easeInOut':
      return popmotion.easeInOut;
    case 'circIn':
      return popmotion.circIn;
    case 'circOut':
      return popmotion.circOut;
    case 'circInOut':
      return popmotion.circInOut;
    case 'backIn':
      return popmotion.backIn;
    case 'backOut':
      return popmotion.backOut;
    case 'backInOut':
      return popmotion.backInOut;
    case 'anticipate':
      return popmotion.anticipate;
    case 'linear':
    default:
      return popmotion.linear;
  }
}

export function resolveMaskUrl(maskFile: string): string {
  if (maskFile.startsWith('./') || maskFile.startsWith('/') || maskFile.startsWith('http://') || maskFile.startsWith('https://')) {
    return maskFile;
  }
  return `./game/mask/${maskFile}`;
}

export interface WrapMaskOptions {
  pixiStage: PixiStage;
  container: PIXI.Container;
  baseAnim: IAnimationObject;
  maskFile: string;
  maskInvert?: boolean;
  maskFeather?: number;
  duration: number;
  ease?: string;
}

/**
 * Wraps an enter animation object with a grayscale rule-mask wipe (`MaskTransitionFilter`).
 * Shared between `changeBg` and `changeFigure`.
 */
export function wrapAnimationWithMaskTransition(options: WrapMaskOptions): IAnimationObject {
  const {
    pixiStage,
    container,
    baseAnim,
    maskFile,
    maskInvert = false,
    maskFeather = 0.12,
    duration,
    ease,
  } = options;

  const maskUrl = resolveMaskUrl(maskFile);
  const maskTex = PIXI.Texture.from(maskUrl);
  const maskFilter = new MaskTransitionFilter(
    maskTex,
    pixiStage.stageWidth,
    pixiStage.stageHeight,
    maskInvert,
    maskFeather,
    false,
  );
  const totalDuration = Math.max(150, duration);
  const easeFn = resolveMaskEasing(ease);
  let maskTween: ReturnType<typeof popmotion.animate> | null = null;
  let cleaned = false;

  const cleanupMask = () => {
    if (cleaned) return;
    cleaned = true;
    if (maskTween) {
      maskTween.stop();
      maskTween = null;
    }
    if (container.filters) {
      const idx = container.filters.indexOf(maskFilter);
      if (idx !== -1) {
        const nextFilters = [...container.filters];
        nextFilters.splice(idx, 1);
        container.filters = nextFilters;
      }
    }
    maskFilter.destroy();
    pixiStage.requestRender();
  };

  return {
    setStartState: () => {
      baseAnim.setStartState();
      const currentFilters = container.filters ? [...container.filters] : [];
      const insertAt = Math.max(0, currentFilters.length - 1);
      currentFilters.splice(insertAt, 0, maskFilter);
      container.filters = currentFilters;
      maskFilter.setProgress(0, maskTex);
      pixiStage.requestRender();
      maskTween = popmotion.animate({
        from: 0,
        to: 1,
        duration: totalDuration,
        ease: easeFn,
        onUpdate: (v) => {
          if (cleaned) return;
          maskFilter.setProgress(v, maskTex);
          pixiStage.requestRender();
        },
      });
    },
    setEndState: () => {
      cleanupMask();
      baseAnim.setEndState();
    },
    tickerFunc: baseAnim.tickerFunc,
    getEndStateEffect: baseAnim.getEndStateEffect,
    forceStopWithoutSetEndState: () => {
      cleanupMask();
      baseAnim.forceStopWithoutSetEndState?.();
    },
  };
}
