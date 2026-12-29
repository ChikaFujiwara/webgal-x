import { logger } from '@/Core/util/logger';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';

export interface PlayBgmOptions {
  exit?: number;
  crossfade?: boolean;
  loopStart?: number;
  loopEnd?: number;
  paused?: boolean;
}

/**
 * 播放bgm
 * @param url bgm路径
 * @param enter 淡入时间（单位毫秒）
 * @param volume 背景音乐 音量调整（0 - 100）
 * @param options 淡出、交叉淡化、循环点等可选参数
 */
export function playBgm(url: string, enter = 0, volume = 100, options: PlayBgmOptions = {}): void {
  logger.debug('playing bgm' + url);
  const exit = Math.max(0, options.exit ?? 0);
  if (url === '') {
    const lastSrc = stageStateManager.getCalculationStageState().bgm.src;
    const fadeOut = exit > 0 ? exit : enter;
    stageStateManager.setStage('bgm', {
      src: lastSrc,
      enter: -fadeOut,
      exit: fadeOut,
      volume,
      paused: false,
    });
  } else {
    stageStateManager.setStage('bgm', {
      src: url,
      enter,
      exit,
      volume,
      ...(options.crossfade ? { crossfade: true } : {}),
      ...(options.loopStart !== undefined ? { loopStart: options.loopStart } : {}),
      ...(options.loopEnd !== undefined ? { loopEnd: options.loopEnd } : {}),
      paused: options.paused ?? false,
    });
  }
}
