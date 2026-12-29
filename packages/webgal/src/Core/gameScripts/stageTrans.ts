import { ISentence } from '@/Core/controller/scene/sceneInterface';
import { createNonePerform, IPerform } from '@/Core/Modules/perform/performInterface';
import { getBooleanArgByKey, getNumberArgByKey, getStringArgByKey } from '@/Core/util/getSentenceArg';
import { WebGAL } from '@/Core/WebGAL';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';

/**
 * Capture a frozen full-stage RenderTexture snapshot and enter a batch transition
 * transaction so subsequent background/figure updates commit atomically on `trans`/`commitTrans`.
 */
export function beginTrans(_sentence: ISentence): IPerform {
  WebGAL.gameplay.pixiStage?.captureStageTransitionSnapshot();
  stageStateManager.beginTransTransaction();
  return createNonePerform();
}

/**
 * Commit any buffered stage mutations atomically and reveal the newly committed stage
 * beneath the snapshot captured by `beginTrans`.
 */
export function trans(sentence: ISentence): IPerform {
  stageStateManager.commitTransTransaction();
  const duration = Math.max(0, getNumberArgByKey(sentence, 'duration') ?? 800);
  const maskFile = getStringArgByKey(sentence, 'mask') ?? '';
  const maskInvert = getBooleanArgByKey(sentence, 'maskInvert') ?? false;
  const maskFeather = getNumberArgByKey(sentence, 'maskFeather') ?? 0.12;
  const ease = getStringArgByKey(sentence, 'ease') ?? 'linear';

  return {
    performName: 'stage-trans',
    duration,
    isHoldOn: false,
    startFunction: () => {
      WebGAL.gameplay.pixiStage?.playStageTransition({
        duration,
        maskFile,
        maskInvert,
        maskFeather,
        ease,
      });
    },
    stopFunction: () => {
      WebGAL.gameplay.pixiStage?.clearStageTransitionSnapshot();
    },
    blockingNext: () => false,
    blockingAuto: () => true,
  };
}
