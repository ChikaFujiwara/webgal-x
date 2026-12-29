import { ISentence } from '@/Core/controller/scene/sceneInterface';
import { createNonePerform, IPerform } from '@/Core/Modules/perform/performInterface';
import { logger } from '@/Core/util/logger';
import { IResult, call } from '../../util/pixiPerformManager/pixiPerformManager';

import { WebGAL } from '@/Core/WebGAL';

/**
 * 运行一段pixi演出
 * @param sentence
 */
export const pixi = (sentence: ISentence): IPerform => {
  const content = sentence.content.trim();
  if (content === 'fx:none') {
    WebGAL.gameplay.performController.unmountPerformByPrefix('PixiPerformfx:', true);
    return createNonePerform();
  }
  if (content === 'waveDistort:off') {
    WebGAL.gameplay.performController.unmountPerformByPrefix('PixiPerformwaveDistort', true);
    return createNonePerform();
  }
  if (content === 'tvNoise:off') {
    WebGAL.gameplay.performController.unmountPerformByPrefix('PixiPerformtvNoise', true);
    return createNonePerform();
  }

  if (content.startsWith('flash:')) {
    const parts = content.slice('flash:'.length).split(':');
    const parsedMs = Number(parts[1]);
    const flashDuration =
      Number.isFinite(parsedMs) && parsedMs > 0 ? Math.max(120, Math.min(1200, parsedMs)) : 300;
    let cleanupFlash: IResult['cleanup'];
    return {
      performName: `PixiPerformFlash-${Math.random().toString(36).slice(2, 8)}`,
      duration: flashDuration,
      isHoldOn: false,
      startFunction: () => {
        const res: IResult = call(content);
        cleanupFlash = res.cleanup;
      },
      stopFunction: () => {
        cleanupFlash?.();
        cleanupFlash = undefined;
      },
      blockingNext: () => false,
      blockingAuto: () => false,
    };
  }

  if (content.startsWith('fx:')) {
    WebGAL.gameplay.performController.unmountPerformByPrefix('PixiPerformfx:', true);
  }

  const pixiPerformName = 'PixiPerform' + content;
  let fg: IResult['fg'];
  let bg: IResult['bg'];
  let cleanup: IResult['cleanup'];

  return {
    performName: pixiPerformName,
    duration: 0,
    isHoldOn: true,
    startFunction: () => {
      const res: IResult = call(content);
      fg = res.fg;
      bg = res.bg;
      cleanup = res.cleanup;
    },
    stopFunction: () => {
      logger.warn('现在正在卸载pixi演出');
      cleanup?.();
      if (fg) {
        fg.container.destroy({ texture: true, baseTexture: true });
        WebGAL.gameplay.pixiStage?.foregroundEffectsContainer.removeChild(fg.container);
        WebGAL.gameplay.pixiStage?.removeAnimation(fg.tickerKey);
      }
      if (bg) {
        bg.container.destroy({ texture: true, baseTexture: true });
        WebGAL.gameplay.pixiStage?.backgroundEffectsContainer.removeChild(bg.container);
        WebGAL.gameplay.pixiStage?.removeAnimation(bg.tickerKey);
      }
    },
    blockingNext: () => false,
    blockingAuto: () => false,
  };
};
