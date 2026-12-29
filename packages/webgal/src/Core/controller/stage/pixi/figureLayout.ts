import type { Sprite, Texture } from 'pixi.js';
import { getFigureBaseX, type IFigureLayoutOptions, type IFigurePosition } from '@/Core/Modules/stage/stageInterface';
import type { WebGALPixiContainer } from './WebGALPixiContainer';

export interface FigureLayoutMetrics {
  targetScale: number;
  targetWidth: number;
  targetHeight: number;
  baseX: number;
  baseY: number;
}

export function computeFigureLayout(
  width: number,
  height: number,
  presetPosition: IFigurePosition,
  stageWidth: number,
  stageHeight: number,
  options?: IFigureLayoutOptions,
): FigureLayoutMetrics {
  const fitMode = options?.fitMode ?? 'contain';
  const targetScale =
    fitMode === 'none'
      ? 1
      : width > 0 && height > 0
      ? Math.min(stageWidth / width, stageHeight / height)
      : 1;
  const targetWidth = width * targetScale;
  const targetHeight = height * targetScale;
  const baseX =
    options?.left !== undefined
      ? options.left + targetWidth / 2
      : getFigureBaseX(presetPosition, stageWidth, targetWidth);
  const baseY =
    options?.top !== undefined
      ? options.top + targetHeight / 2
      : targetHeight < stageHeight
      ? stageHeight / 2 + (stageHeight - targetHeight) / 2
      : stageHeight / 2;
  return { targetScale, targetWidth, targetHeight, baseX, baseY };
}

export function applyFigureLayout(
  container: WebGALPixiContainer,
  sprite: Sprite,
  texture: Texture,
  presetPosition: IFigurePosition,
  stageWidth: number,
  stageHeight: number,
  options?: IFigureLayoutOptions,
): FigureLayoutMetrics {
  const metrics = computeFigureLayout(texture.width, texture.height, presetPosition, stageWidth, stageHeight, options);
  sprite.scale.set(metrics.targetScale, metrics.targetScale);
  sprite.anchor.set(0.5);
  sprite.position.set(0, stageHeight / 2);
  container.setBaseY(metrics.baseY);
  container.setBaseX(metrics.baseX);
  container.pivot.set(0, stageHeight / 2);
  return metrics;
}
