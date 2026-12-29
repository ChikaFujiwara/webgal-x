import * as PIXI from 'pixi.js';
import { ISentence } from '@/Core/controller/scene/sceneInterface';
import { createNonePerform, IPerform } from '@/Core/Modules/perform/performInterface';
import { IFreeFigure } from '@/Core/Modules/stage/stageInterface';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import {
  getBooleanArgByKey,
  getFigurePositionFromArgs,
  getNumberArgByKey,
  getStringArgByKey,
} from '@/Core/util/getSentenceArg';
import { logger } from '@/Core/util/logger';
import { WebGAL } from '@/Core/WebGAL';

/**
 * In-place smooth tween of a free figure's pixel coordinates, preset slot, or scale mode
 * without destroying/recreating the underlying Pixi object.
 */
export function moveFigure(sentence: ISentence): IPerform {
  const idArg = getStringArgByKey(sentence, 'id') ?? '';
  const targetId = idArg || sentence.content.trim();
  if (!targetId) {
    logger.warn('moveFigure requires -id=<figureId>');
    return createNonePerform();
  }

  const currentState = stageStateManager.getCalculationStageState();
  const existing = currentState.freeFigure.find((e) => e.key === targetId);
  if (!existing) {
    logger.warn(`moveFigure target not found in freeFigure: ${targetId}`);
    return createNonePerform();
  }

  const argPos = getFigurePositionFromArgs(sentence);
  const argX = getNumberArgByKey(sentence, 'x');
  const argY = getNumberArgByKey(sentence, 'y');
  const argDx = getNumberArgByKey(sentence, 'dx');
  const argDy = getNumberArgByKey(sentence, 'dy');
  const argScale = getNumberArgByKey(sentence, 'scale');
  const argDScaleX = getNumberArgByKey(sentence, 'dScaleX');
  const argDScaleY = getNumberArgByKey(sentence, 'dScaleY');
  const noScaleArg = getBooleanArgByKey(sentence, 'noScale');
  const duration = Math.max(0, getNumberArgByKey(sentence, 'duration') ?? 300);
  const ease = getStringArgByKey(sentence, 'ease') ?? 'easeOut';

  const basePosition = argPos || existing.basePosition;

  // Deterministic read-only query from calculationStageState first
  const queriedFig = WebGAL.stageQuery.figure(targetId);
  const liveObj = WebGAL.gameplay.pixiStage?.getStageObjByKey(targetId);
  const liveContainer = liveObj?.pixiContainer ?? null;
  const liveSprite = liveContainer?.children?.[0] as PIXI.Sprite | undefined;

  let nextLeft: number | undefined;
  let extraEffectDx = 0;
  if (argX !== null) {
    nextLeft = argX;
  } else if (argDx !== null) {
    if (existing.left !== undefined) {
      nextLeft = existing.left + argDx;
    } else if (queriedFig && (queriedFig.x !== 0 || !liveContainer)) {
      nextLeft = existing.left;
      extraEffectDx = argDx;
    } else if (liveContainer && liveSprite) {
      nextLeft = liveContainer.getBaseX() - Math.abs(liveSprite.width) / 2 + argDx;
    } else {
      nextLeft = existing.left;
      extraEffectDx = argDx;
    }
  } else if (argPos) {
    nextLeft = undefined;
  } else {
    nextLeft = existing.left;
  }

  let nextTop: number | undefined;
  let extraEffectDy = 0;
  if (argY !== null) {
    nextTop = argY;
  } else if (argDy !== null) {
    if (existing.top !== undefined) {
      nextTop = existing.top + argDy;
    } else if (queriedFig && (queriedFig.y !== 0 || !liveContainer)) {
      nextTop = existing.top;
      extraEffectDy = argDy;
    } else if (liveContainer && liveSprite) {
      nextTop = liveContainer.getBaseY() - Math.abs(liveSprite.height) / 2 + argDy;
    } else {
      nextTop = existing.top;
      extraEffectDy = argDy;
    }
  } else if (argPos) {
    nextTop = undefined;
  } else {
    nextTop = existing.top;
  }

  const nextFitMode = noScaleArg !== null ? (noScaleArg ? 'none' : undefined) : existing.fitMode;

  const nextFigure: IFreeFigure = {
    key: targetId,
    name: existing.name,
    basePosition,
    ...(nextLeft !== undefined ? { left: nextLeft } : {}),
    ...(nextTop !== undefined ? { top: nextTop } : {}),
    ...(nextFitMode !== undefined ? { fitMode: nextFitMode } : {}),
  };

  stageStateManager.setFreeFigureByKey(nextFigure);

  if (extraEffectDx !== 0 || extraEffectDy !== 0 || argScale !== null || argDScaleX !== null || argDScaleY !== null) {
    const prevEffect = currentState.effects.find((e) => e.target === targetId)?.transform;
    const prevPos = prevEffect?.position ?? { x: 0, y: 0 };
    const prevScale = prevEffect?.scale ?? { x: queriedFig?.scaleX ?? 1, y: queriedFig?.scaleY ?? 1 };
    const nextScale =
      argScale !== null
        ? { x: argScale, y: argScale }
        : argDScaleX !== null || argDScaleY !== null
        ? { x: (prevScale.x ?? 1) + (argDScaleX ?? 0), y: (prevScale.y ?? 1) + (argDScaleY ?? 0) }
        : undefined;
    stageStateManager.updateEffect({
      target: targetId,
      transform: {
        ...(extraEffectDx !== 0 || extraEffectDy !== 0
          ? {
              position: {
                x: (prevPos.x ?? 0) + extraEffectDx,
                y: (prevPos.y ?? 0) + extraEffectDy,
              },
            }
          : {}),
        ...(nextScale ? { scale: nextScale } : {}),
      },
    });
  }

  WebGAL.figureMoveManager.mark(targetId, { duration, ease });

  const moveAnimKey = `${targetId}-move`;
  return {
    performName: `animation-${targetId}#move`,
    duration,
    isHoldOn: false,
    startFunction: () => {},
    stopFunction: () => {
      WebGAL.gameplay.pixiStage?.removeAnimation(moveAnimKey);
    },
    blockingNext: () => false,
    blockingAuto: () => true,
  };
}
