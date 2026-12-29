import { v4 as uuid } from 'uuid';
import { getFigureBaseX, type IFigurePosition } from '@/Core/Modules/stage/stageInterface';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { WebGALPixiContainer } from '@/Core/controller/stage/pixi/WebGALPixiContainer';
import type PixiStage from '@/Core/controller/stage/pixi/PixiController';
import { figureCash } from '@/Core/gameScripts/vocal/conentsCash';
import { baseBlinkParam, baseFocusParam, type BlinkParam, type FocusParam } from '@/Core/plugin/optionalServices';
import { Live2D } from '@/Core/WebGAL';
import { logger } from '@/Core/util/logger';

export function addLive2dFigureImpl(
  pixiStage: PixiStage,
  key: string,
  jsonPath: string,
  pos: IFigurePosition,
): void {
  try {
    const stageWidth = pixiStage.stageWidth;
    const stageHeight = pixiStage.stageHeight;

    figureCash.push(jsonPath);

    const thisFigureContainer = new WebGALPixiContainer();

    const setFigIndex = pixiStage.figureObjects.findIndex((e) => e.key === key);
    if (setFigIndex >= 0) {
      pixiStage.removeStageObjectByKey(key);
    }

    const metadata = pixiStage.getFigureMetadataByKey(key);
    if (metadata) {
      if (metadata.zIndex) {
        thisFigureContainer.zIndex = metadata.zIndex;
      }
      if (metadata.blendMode) {
        thisFigureContainer.blendMode = metadata.blendMode;
      }
    }
    pixiStage.figureContainer.addChild(thisFigureContainer);
    const figureUuid = uuid();
    pixiStage.figureObjects.push({
      uuid: figureUuid,
      key,
      pixiContainer: thisFigureContainer,
      sourceUrl: jsonPath,
      sourceType: 'live2d',
      sourceExt: 'json',
    });

    const setup = () => {
      if (thisFigureContainer && pixiStage.getStageObjByUuid(figureUuid)) {
        return (async function () {
          await Live2D.ready;
          if (!Live2D.isAvailable || !pixiStage.getStageObjByUuid(figureUuid)) return;
          let overrideBounds: [number, number, number, number] = [0, 0, 0, 0];
          const mot = stageStateManager.getViewStageState().live2dMotion.find((e) => e.target === key);
          if (mot?.overrideBounds) {
            overrideBounds = mot.overrideBounds;
          }
          const models = await Promise.all([
            Live2D.Live2DModel.from(jsonPath, {
              autoInteract: false,
              overWriteBounds: {
                x0: overrideBounds[0],
                y0: overrideBounds[1],
                x1: overrideBounds[2],
                y1: overrideBounds[3],
              },
            }),
          ]);

          models.forEach((model) => {
            if (!pixiStage.getStageObjByUuid(figureUuid)) {
              model.destroy();
              return;
            }
            const scaleX = stageWidth / model.width;
            const scaleY = stageHeight / model.height;
            const targetScale = Math.min(scaleX, scaleY);
            const targetWidth = model.width * targetScale;
            const targetHeight = model.height * targetScale;
            model.scale.x = targetScale;
            model.scale.y = targetScale;
            model.anchor.set(0.5);
            model.pivot.x += (overrideBounds[0] + overrideBounds[2]) * 0.5;
            model.pivot.y += (overrideBounds[1] + overrideBounds[3]) * 0.5;
            model.position.x = 0;
            model.position.y = stageHeight / 2;

            let baseY = stageHeight / 2;
            if (targetHeight < stageHeight) {
              baseY = stageHeight / 2 + (stageHeight - targetHeight) / 2;
            }
            thisFigureContainer.setBaseY(baseY);
            thisFigureContainer.setBaseX(getFigureBaseX(pos, stageWidth, targetWidth));

            thisFigureContainer.pivot.set(0, stageHeight / 2);

            const animationIndex = 0;
            const priorityNumber = 3;

            let motionToSet = '';
            const motionFromState = stageStateManager.getViewStageState().live2dMotion.find((e) => e.target === key);
            if (motionFromState) {
              motionToSet = motionFromState.motion;
            }
            pixiStage.updateL2dMotionByKey(key, motionToSet);
            model.motion(motionToSet, animationIndex, priorityNumber);

            let expressionToSet = '';
            const expressionFromState = stageStateManager
              .getViewStageState()
              .live2dExpression.find((e) => e.target === key);
            if (expressionFromState) {
              expressionToSet = expressionFromState.expression;
            }
            pixiStage.updateL2dExpressionByKey(key, expressionToSet);
            model.expression(expressionToSet);

            let blinkToSet: BlinkParam = baseBlinkParam;
            const blinkFromState = stageStateManager.getViewStageState().live2dBlink.find((e) => e.target === key);
            if (blinkFromState) {
              blinkToSet = { ...blinkToSet, ...blinkFromState.blink };
            }
            pixiStage.updateL2dBlinkByKey(key, blinkToSet);
            model.internalModel?.setBlinkParam(blinkToSet);

            let focusToSet: FocusParam = baseFocusParam;
            const focusFromState = stageStateManager.getViewStageState().live2dFocus.find((e) => e.target === key);
            if (focusFromState) {
              focusToSet = { ...focusToSet, ...focusFromState.focus };
            }
            pixiStage.updateL2dFocusByKey(key, focusToSet);
            model.internalModel?.focusController?.focus(focusToSet.x, focusToSet.y, focusToSet.instant);

            Live2D.SoundManager.volume = 0;

            thisFigureContainer.addChild(model);
            pixiStage.notifyTargetReferenceBoxChanged(key);
            pixiStage.requestRender();
          });
        })().catch((error) => logger.warn(`Live2D 加载失败：${jsonPath}`, error));
      }
    };

    pixiStage.loadStageAsset(figureUuid, setup);
  } catch (error) {
    console.error('Live2d Module err: ' + error);
  }
}
