import { ISentence } from '@/Core/controller/scene/sceneInterface';
import { logger } from '@/Core/util/logger';
import { webgalStore } from '@/store/store';
import { getBooleanArgByKey, getNumberArgByKey, getStringArgByKey } from '@/Core/util/getSentenceArg';
import { createNonePerform, IPerform } from '@/Core/Modules/perform/performInterface';
import { WebGAL } from '@/Core/WebGAL';
import { WEBGAL_NONE } from '@/Core/constants';
import { soundEffectManager } from '@/Core/controller/stage/soundEffectManager';

/**
 * 播放一段效果音（支持多通道、独立循环、淡入淡出、声像与 game/se/ 目录回退）
 * @param sentence 语句
 */
export const playEffect = (sentence: ISentence): IPerform => {
  logger.debug('play SE');
  const id = getStringArgByKey(sentence, 'id') ?? '';
  const channel = getStringArgByKey(sentence, 'channel') ?? '';
  const explicitLoop = getBooleanArgByKey(sentence, 'loop');

  let performInitName = 'effect-sound';
  let isLoop = false;
  if (channel) {
    performInitName = `effect-sound-${channel}`;
    isLoop = explicitLoop ?? false;
  } else if (id) {
    performInitName = `effect-sound-${id}`;
    // Preserve legacy behavior: `-id=` alone loops unless `-loop=false` is explicitly passed
    isLoop = explicitLoop ?? true;
  } else {
    isLoop = explicitLoop ?? false;
  }

  const enter = Math.max(0, getNumberArgByKey(sentence, 'enter') ?? getNumberArgByKey(sentence, 'fadeIn') ?? 0);
  const exit = Math.max(0, getNumberArgByKey(sentence, 'exit') ?? getNumberArgByKey(sentence, 'fadeOut') ?? 0);
  const rawPan = getNumberArgByKey(sentence, 'pan') ?? 0;
  const pan = Math.max(-1, Math.min(1, Math.abs(rawPan) > 1 ? rawPan / 100 : rawPan));

  let url = sentence.content;
  const useSeDir = (getBooleanArgByKey(sentence, 'se') ?? false) || getStringArgByKey(sentence, 'dir') === 'se';
  if (useSeDir && url.startsWith('./game/vocal/')) {
    url = `./game/se/${url.slice('./game/vocal/'.length)}`;
  }

  // Stop request (`playEffect:none`)
  if (!url || url === WEBGAL_NONE) {
    if (exit > 0 && soundEffectManager.hasChannel(performInitName)) {
      soundEffectManager.fadeOutAndStop(performInitName, exit, () => {
        WebGAL.gameplay.performController.unmountPerform(performInitName, true);
      });
    } else {
      soundEffectManager.stopImmediate(performInitName);
      WebGAL.gameplay.performController.unmountPerform(performInitName, true);
    }
    return createNonePerform({ blockingAuto: false });
  }

  // Replace any prior SE on the same channel
  soundEffectManager.stopImmediate(performInitName);
  WebGAL.gameplay.performController.unmountPerform(performInitName, true);

  let isOver = false;
  let seElement: HTMLAudioElement | null = null;
  let fallbackTried = false;

  return {
    performName: performInitName,
    duration: 1000 * 60 * 60,
    isHoldOn: isLoop,
    skipNextCollect: true,
    startFunction: () => {
      let volume = getNumberArgByKey(sentence, 'volume') ?? 100;
      volume = Math.max(0, Math.min(volume, 100));
      seElement = document.createElement('audio');
      seElement.src = url;
      if (isLoop) {
        seElement.loop = true;
      }
      const userDataState = webgalStore.getState().userData;
      const mainVol = userDataState.optionData.volumeMain;
      const seVolPct = userDataState.optionData?.seVolume ?? 100;
      const masterScale = mainVol * 0.01 * seVolPct * 0.01;
      const baseVolume = volume * 0.01;
      seElement.currentTime = 0;

      const endFunc = () => {
        if (isOver) return;
        isOver = true;
        soundEffectManager.stopImmediate(performInitName);
        WebGAL.gameplay.performController.unmountPerform(performInitName);
      };
      seElement.onended = endFunc;
      seElement.addEventListener('error', () => {
        if (!fallbackTried && seElement) {
          let altUrl = '';
          if (url.startsWith('./game/vocal/')) {
            altUrl = `./game/se/${url.slice('./game/vocal/'.length)}`;
          } else if (url.startsWith('./game/se/')) {
            altUrl = `./game/vocal/${url.slice('./game/se/'.length)}`;
          }
          if (altUrl) {
            fallbackTried = true;
            url = altUrl;
            seElement.src = altUrl;
            seElement.play().catch(() => endFunc());
            return;
          }
        }
        logger.error(`播放效果音失败: ${url}`);
        endFunc();
      });

      soundEffectManager.register(performInitName, seElement, {
        baseVolume,
        masterScale,
        enterMs: enter,
        pan,
      });
      seElement.play().catch(() => {});
    },
    blockingAuto(): boolean {
      if (isLoop) return false;
      return !isOver;
    },
    blockingNext(): boolean {
      return false;
    },
    stopFunction(): void {
      isOver = true;
      soundEffectManager.stopImmediate(performInitName);
      seElement = null;
    },
  };
};
