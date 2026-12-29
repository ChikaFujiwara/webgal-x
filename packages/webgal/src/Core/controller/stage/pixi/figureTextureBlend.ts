import { Matrix, Renderer, Sprite, Texture } from 'pixi.js';
import { DEFAULT_FIG_IN_DURATION } from '@/Core/constants';
import { IFigureLayoutOptions, IFigurePosition } from '@/Core/Modules/stage/stageInterface';
import { logger } from '@/Core/util/logger';
import PixiStage, { IAnimationObject } from './PixiController';
import { stringToEasing } from './animations/timeline';
import { applyFigureLayout } from './figureLayout';
import { CrossDissolveRect, FigureCrossDissolveMesh } from './shaders/FigureCrossDissolveMesh';

export interface FigureCrossDissolveOptions {
  stage: PixiStage;
  objectKey: string;
  sprite: Sprite;
  oldTexture: Texture;
  newTexture: Texture;
  presetPosition: IFigurePosition;
  unionRect: CrossDissolveRect;
  newLocalToOldUv: Matrix;
  newLocalToNewUv: Matrix;
  duration: number;
  ease: string;
  oldAlpha: number;
  newAlpha: number;
  finalAlpha: number;
  layout?: IFigureLayoutOptions;
}

/**
 * 使用单个 GPU Cross-Dissolve Mesh 在原容器内完成线性混合，不再每帧分配/重绘离屏 RenderTexture。
 */
export function createFigureTextureBlend(options: FigureCrossDissolveOptions) {
  const {
    stage,
    objectKey,
    sprite,
    oldTexture,
    newTexture,
    presetPosition,
    unionRect,
    newLocalToOldUv,
    newLocalToNewUv,
    duration,
    ease,
    oldAlpha,
    newAlpha,
    finalAlpha,
    layout,
  } = options;

  const renderer = stage.currentApp?.renderer;
  const container = stage.getStageObjByKey(objectKey)?.pixiContainer;
  if (!container || container.destroyed || !(renderer instanceof Renderer) || renderer.context.isLost) {
    return;
  }

  let mesh: FigureCrossDissolveMesh;
  try {
    mesh = new FigureCrossDissolveMesh({
      oldTexture,
      newTexture,
      unionRect,
      newLocalToOldUv,
      newLocalToNewUv,
      oldAlpha,
      newAlpha,
    });
  } catch (error) {
    logger.warn('立绘 GPU 交叉溶解不可用，保留默认过渡', error);
    return;
  }

  const effectiveDuration = duration > 0 ? duration : DEFAULT_FIG_IN_DURATION;
  const easing = stringToEasing(ease);

  return {
    attach(release: () => void): IAnimationObject {
      let elapsed = 0;
      let disposed = false;

      const finish = () => {
        if (disposed) return;
        disposed = true;
        if (mesh.parent) {
          mesh.parent.removeChild(mesh);
        }
        if (!mesh.destroyed) {
          mesh.destroy({ children: false });
        }
        if (!container.destroyed && !sprite.destroyed) {
          sprite.texture = newTexture;
          applyFigureLayout(container, sprite, newTexture, presetPosition, stage.stageWidth, stage.stageHeight, layout);
          container.alphaFilterVal = finalAlpha;
          container.addChildAt(sprite, 0);
          stage.notifyTargetReferenceBoxChanged(objectKey);
        } else if (!sprite.destroyed) {
          // removeStageObjectByKey 可能先销毁了 container 及其当前子级，需显式释放已摘下的 sprite
          sprite.destroy({ texture: false, baseTexture: false });
        }
        release();
        stage.requestRender();
      };

      if (sprite.parent === container) {
        container.removeChild(sprite);
      }
      container.addChildAt(mesh, 0);
      mesh.setProgress(0);
      stage.requestRender();

      return {
        setStartState: () => {},
        setEndState: finish,
        forceStopWithoutSetEndState: finish,
        tickerFunc: () => {
          if (disposed) return;
          elapsed += stage.currentApp!.ticker.deltaMS;
          const t = Math.min(elapsed / effectiveDuration, 1);
          const progress = easing(t);
          try {
            if (t >= 1 || renderer.context.isLost) {
              finish();
            } else {
              mesh.setProgress(progress);
              stage.requestRender();
            }
          } catch (error) {
            logger.warn('立绘交叉溶解中断，显示目标图片', error);
            finish();
          }
        },
      };
    },
  };
}
