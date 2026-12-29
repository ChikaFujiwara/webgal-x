import { Matrix, Point, Renderer, Sprite, Texture, Transform, VideoResource } from 'pixi.js';
import { WebGAL } from '@/Core/WebGAL';
import { DEFAULT_FIG_IN_DURATION } from '@/Core/constants';
import { IFigureLayoutOptions, IFigurePosition, ITransform } from '@/Core/Modules/stage/stageInterface';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { logger } from '@/Core/util/logger';
import PixiStage, { IAnimationObject, IStageObject } from './PixiController';
import { GifResource } from './GifResource';
import { FigureDiffMark } from './figureDiff';
import { applyFigureLayout, computeFigureLayout } from './figureLayout';
import { createFigureTextureBlend } from './figureTextureBlend';
import { CrossDissolveRect } from './shaders/FigureCrossDissolveMesh';
import { applyTransformToPixiContainer } from './stageEffectTransform';
import { WebGALPixiContainer } from './WebGALPixiContainer';

export interface PrepareFigureDiffResult {
  handled: boolean;
  animation?: IAnimationObject;
}

interface Aabb {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface CrossDissolveGeometry {
  unionRect: CrossDissolveRect;
  newLocalToOldUv: Matrix;
  newLocalToNewUv: Matrix;
}

function isStaticTexture(texture?: Texture): texture is Texture {
  return (
    !!texture?.valid &&
    !texture.trim &&
    !texture.rotate &&
    !(texture.baseTexture.resource instanceof GifResource || texture.baseTexture.resource instanceof VideoResource)
  );
}

function isInvertible(m: Matrix): boolean {
  return Math.abs(m.a * m.d - m.b * m.c) >= 1e-6;
}

function computeQuadAabb(matrix: Matrix): Aabb {
  const p = new Point();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [u, v] of [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ]) {
    p.set(u, v);
    matrix.apply(p, p);
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

function boxesOverlap(a: Aabb, b: Aabb): boolean {
  return a.maxX > b.minX && b.maxX > a.minX && a.maxY > b.minY && b.maxY > a.minY;
}

function buildOldUvToFigMatrix(container: WebGALPixiContainer, sprite: Sprite, oldTexture: Texture): Matrix {
  container.transform.updateLocalTransform();
  sprite.transform.updateLocalTransform();
  const oldSpriteToFig = container.localTransform.clone().append(sprite.localTransform);
  const oldUvToSpriteLocal = new Matrix(
    oldTexture.width,
    0,
    0,
    oldTexture.height,
    -oldTexture.width / 2,
    -oldTexture.height / 2,
  );
  return oldSpriteToFig.append(oldUvToSpriteLocal);
}

function computeCrossDissolveGeometry(
  stage: PixiStage,
  oldUvToFig: Matrix,
  newTexture: Texture,
  presetPosition: IFigurePosition,
  targetTransform: ITransform | undefined,
  requireOverlap: boolean,
  layout?: IFigureLayoutOptions,
): CrossDissolveGeometry | undefined {
  const metrics = computeFigureLayout(
    newTexture.width,
    newTexture.height,
    presetPosition,
    stage.stageWidth,
    stage.stageHeight,
    layout,
  );

  const newTransform = new Transform();
  newTransform.position.set(
    metrics.baseX + (targetTransform?.position?.x ?? 0),
    metrics.baseY + (targetTransform?.position?.y ?? 0),
  );
  newTransform.pivot.set(0, stage.stageHeight / 2);
  newTransform.scale.set(targetTransform?.scale?.x ?? 1, targetTransform?.scale?.y ?? 1);
  newTransform.rotation = targetTransform?.rotation ?? 0;
  newTransform.updateLocalTransform();

  const newContainerToFig = newTransform.localTransform;
  if (!isInvertible(newContainerToFig) || !isInvertible(oldUvToFig)) {
    return undefined;
  }

  const newUvToNewLocal = new Matrix(
    metrics.targetWidth,
    0,
    0,
    metrics.targetHeight,
    -metrics.targetWidth / 2,
    stage.stageHeight / 2 - metrics.targetHeight / 2,
  );
  if (!isInvertible(newUvToNewLocal)) {
    return undefined;
  }

  if (requireOverlap) {
    const newUvToFig = newContainerToFig.clone().append(newUvToNewLocal);
    const oldBox = computeQuadAabb(oldUvToFig);
    const newBox = computeQuadAabb(newUvToFig);
    if (!boxesOverlap(oldBox, newBox)) {
      return undefined;
    }
  }

  const figToNewLocal = newContainerToFig.clone().invert();
  const oldUvToNewLocal = figToNewLocal.append(oldUvToFig);
  if (!isInvertible(oldUvToNewLocal)) {
    return undefined;
  }

  const oldBoxLocal = computeQuadAabb(oldUvToNewLocal);
  const newMinX = -metrics.targetWidth / 2;
  const newMaxX = metrics.targetWidth / 2;
  const newMinY = stage.stageHeight / 2 - metrics.targetHeight / 2;
  const newMaxY = stage.stageHeight / 2 + metrics.targetHeight / 2;

  return {
    unionRect: {
      minX: Math.min(oldBoxLocal.minX, newMinX),
      minY: Math.min(oldBoxLocal.minY, newMinY),
      maxX: Math.max(oldBoxLocal.maxX, newMaxX),
      maxY: Math.max(oldBoxLocal.maxY, newMaxY),
    },
    newLocalToOldUv: oldUvToNewLocal.clone().invert(),
    newLocalToNewUv: newUvToNewLocal.clone().invert(),
  };
}

function getTargetTransform(key: string): ITransform | undefined {
  const state = stageStateManager.getCalculationStageState();
  return state.effects.find((effect) => effect.target === key)?.transform;
}

function snapFigureToTexture(
  stage: PixiStage,
  object: IStageObject,
  container: WebGALPixiContainer,
  sprite: Sprite,
  newTexture: Texture,
  presetPosition: IFigurePosition,
  targetTransform: ITransform | undefined,
  layout?: IFigureLayoutOptions,
): void {
  if (!container.destroyed && !sprite.destroyed) {
    sprite.texture = newTexture;
    applyFigureLayout(container, sprite, newTexture, presetPosition, stage.stageWidth, stage.stageHeight, layout);
    applyTransformToPixiContainer(container, targetTransform);
    stage.notifyTargetReferenceBoxChanged(object.key);
  }
  stage.requestRender();
}

function mountBlendOnContainer(
  stage: PixiStage,
  object: IStageObject,
  container: WebGALPixiContainer,
  sprite: Sprite,
  oldTexture: Texture,
  newTexture: Texture,
  presetPosition: IFigurePosition,
  geometry: CrossDissolveGeometry,
  targetTransform: ITransform | undefined,
  mark: FigureDiffMark,
  oldAlphaInput: number,
  onReadyToAttach: () => () => void,
  layout?: IFigureLayoutOptions,
): IAnimationObject | undefined {
  const finalAlpha = mark.newAlpha ?? targetTransform?.alpha ?? 1;
  const sameAlpha = Math.abs(oldAlphaInput - finalAlpha) < 1e-4;

  const blend = createFigureTextureBlend({
    stage,
    objectKey: object.key,
    sprite,
    oldTexture,
    newTexture,
    presetPosition,
    unionRect: geometry.unionRect,
    newLocalToOldUv: geometry.newLocalToOldUv,
    newLocalToNewUv: geometry.newLocalToNewUv,
    duration: mark.duration,
    ease: mark.ease,
    oldAlpha: sameAlpha ? 1 : oldAlphaInput,
    newAlpha: sameAlpha ? 1 : finalAlpha,
    finalAlpha,
    layout,
  });
  if (!blend) return undefined;

  const release = onReadyToAttach();
  applyFigureLayout(container, sprite, newTexture, presetPosition, stage.stageWidth, stage.stageHeight, layout);
  applyTransformToPixiContainer(container, sameAlpha ? targetTransform : { ...targetTransform, alpha: 1 });

  return blend.attach(release);
}

/**
 * 准备同槽位静态立绘的 GPU Cross-Dissolve 过渡：
 * - 新纹理已就绪：立即挂载单 Pass 线性插值 Mesh（duration <= 0 时直接瞬切）。
 * - 新纹理尚未就绪：保持旧图稳定显示不退场，待加载完成后再启动混合，消除缓存未命中时的闪空帧。
 */
export function prepareFigureDiff(
  object: IStageObject,
  url: string,
  presetPosition: IFigurePosition,
  mark?: FigureDiffMark,
  layout?: IFigureLayoutOptions,
): PrepareFigureDiffResult {
  const stage = WebGAL.gameplay.pixiStage;
  const container = object.pixiContainer;
  if (!stage?.currentApp || !container || object.sourceType !== 'img' || object.isExiting || object.releaseInstance) {
    return { handled: false };
  }
  if (WebGAL.gameplay.skipAnimation || stage.getAllLockedObject().includes(object.key)) {
    return { handled: false };
  }
  const renderer = stage.currentApp.renderer;
  if (!(renderer instanceof Renderer) || renderer.context.isLost) {
    return { handled: false };
  }
  if (stage.getExtName(url) === 'gif') {
    return { handled: false };
  }
  const sprite = container.children[0];
  if (container.children.length !== 1 || !(sprite instanceof Sprite)) {
    return { handled: false };
  }

  // 起点是 Sprite 实际显示的图，可能是口型眨眼图（闭嘴图常与原图相同）；差分优先于口型眨眼。
  const oldRequest = { url: object.textureUrl ?? object.sourceUrl, kind: 'texture' as const };
  const newRequest = { url, kind: 'texture' as const };
  const oldTexture = stage.assets.getReady<Texture>(oldRequest);
  if (!isStaticTexture(oldTexture) || sprite.texture !== oldTexture) {
    return { handled: false };
  }

  const effectiveMark: FigureDiffMark = mark ?? {
    sourceUrl: object.sourceUrl,
    targetUrl: url,
    mode: 'diff',
    duration: DEFAULT_FIG_IN_DURATION,
    ease: '',
    preserveOrder: true,
  };
  const requireOverlap = effectiveMark.mode === 'replace';
  const targetTransform = getTargetTransform(object.key);
  const oldAlphaInput = effectiveMark.oldAlpha ?? container.alphaFilterVal ?? 1;
  const oldUvToFig = buildOldUvToFigMatrix(container, sprite, oldTexture);

  const transferOwnership = () => {
    const owner = `${object.uuid}-diff`;
    stage.assets.retain(owner, oldRequest);
    stage.assets.retain(owner, newRequest);
    stage.assets.release(object.uuid);
    stage.assets.retain(object.uuid, newRequest);
    object.sourceUrl = url;
    object.textureRequests = undefined;
    object.textureUrl = undefined;
    object.isDiffBlending = true;
    object.sourceExt = stage.getExtName(url);
    return owner;
  };

  // 快路径：目标纹理已就绪
  const readyNewTexture = stage.assets.getReady<Texture>(newRequest);
  if (readyNewTexture) {
    if (!isStaticTexture(readyNewTexture)) {
      return { handled: false };
    }
    if (effectiveMark.duration <= 0) {
      if (
        requireOverlap &&
        !computeCrossDissolveGeometry(stage, oldUvToFig, readyNewTexture, presetPosition, targetTransform, true, layout)
      ) {
        return { handled: false };
      }
      const owner = transferOwnership();
      snapFigureToTexture(stage, object, container, sprite, readyNewTexture, presetPosition, targetTransform, layout);
      stage.assets.release(owner);
      object.isDiffBlending = false;
      return { handled: true };
    }

    const geometry = computeCrossDissolveGeometry(
      stage,
      oldUvToFig,
      readyNewTexture,
      presetPosition,
      targetTransform,
      requireOverlap,
      layout,
    );
    if (!geometry) {
      return { handled: false };
    }

    const animation = mountBlendOnContainer(
      stage,
      object,
      container,
      sprite,
      oldTexture,
      readyNewTexture,
      presetPosition,
      geometry,
      targetTransform,
      effectiveMark,
      oldAlphaInput,
      () => {
        const owner = transferOwnership();
        return () => {
          stage.assets.release(owner);
          object.releaseInstance = undefined;
          object.isDiffBlending = false;
        };
      },
      layout,
    );
    if (!animation) {
      return { handled: false };
    }

    object.releaseInstance = () => {
      stage.removeAnimation(`${object.key}-softin`);
      animation.setEndState();
    };
    return { handled: true, animation };
  }

  // 慢路径：新纹理仍在加载，保留旧图稳定在屏，加载就绪后再启动 Cross-Dissolve
  const owner = transferOwnership();
  let settled = false;
  let aborted = false;
  let activeBlend: IAnimationObject | undefined;

  const cleanupState = () => {
    stage.assets.release(owner);
    object.releaseInstance = undefined;
    object.isDiffBlending = false;
  };

  object.releaseInstance = () => {
    aborted = true;
    settled = true;
    stage.removeAnimation(`${object.key}-softin`);
    if (activeBlend) {
      activeBlend.setEndState();
    } else {
      cleanupState();
    }
  };

  void stage.assets
    .ensureReady<Texture>(newRequest)
    .then((loadedTexture) => {
      if (aborted || container.destroyed || object.isExiting || object.sourceUrl !== url) {
        if (!activeBlend) cleanupState();
        return;
      }

      const latestTargetTransform = getTargetTransform(object.key);
      if (settled || WebGAL.gameplay.skipAnimation || effectiveMark.duration <= 0 || !isStaticTexture(loadedTexture)) {
        snapFigureToTexture(stage, object, container, sprite, loadedTexture, presetPosition, latestTargetTransform, layout);
        cleanupState();
        return;
      }

      const liveOldUvToFig =
        sprite.parent === container && sprite.texture === oldTexture
          ? buildOldUvToFigMatrix(container, sprite, oldTexture)
          : oldUvToFig;

      const geometry = computeCrossDissolveGeometry(
        stage,
        liveOldUvToFig,
        loadedTexture,
        presetPosition,
        latestTargetTransform,
        requireOverlap,
        layout,
      );
      if (!geometry) {
        snapFigureToTexture(stage, object, container, sprite, loadedTexture, presetPosition, latestTargetTransform, layout);
        cleanupState();
        return;
      }

      activeBlend = mountBlendOnContainer(
        stage,
        object,
        container,
        sprite,
        oldTexture,
        loadedTexture,
        presetPosition,
        geometry,
        latestTargetTransform,
        effectiveMark,
        oldAlphaInput,
        () => cleanupState,
        layout,
      );
      if (!activeBlend) {
        snapFigureToTexture(stage, object, container, sprite, loadedTexture, presetPosition, latestTargetTransform, layout);
        cleanupState();
      }
    })
    .catch((error) => {
      logger.warn(`立绘资源加载失败，无法执行交叉溶解: ${url}`, error);
      cleanupState();
      stage.removeAnimation(`${object.key}-softin`);
    });

  return {
    handled: true,
    animation: {
      setStartState: () => {},
      setEndState: () => {
        settled = true;
        if (activeBlend) {
          activeBlend.setEndState();
        } else if (object.isExiting || container.destroyed) {
          aborted = true;
          cleanupState();
        }
      },
      forceStopWithoutSetEndState: () => {
        settled = true;
        if (activeBlend) {
          activeBlend.forceStopWithoutSetEndState?.();
        } else if (object.isExiting || container.destroyed) {
          aborted = true;
          cleanupState();
        }
      },
      tickerFunc: (delta: number) => {
        if (activeBlend) {
          activeBlend.tickerFunc.call(delta, delta);
        }
      },
    },
  };
}
