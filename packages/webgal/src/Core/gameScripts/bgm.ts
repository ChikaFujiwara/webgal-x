import { ISentence } from '@/Core/controller/scene/sceneInterface';
import { createNonePerform, IPerform } from '@/Core/Modules/perform/performInterface';
import { playBgm } from '@/Core/controller/stage/playBgm';
import { getBooleanArgByKey, getNumberArgByKey, getStringArgByKey } from '@/Core/util/getSentenceArg';
import { webgalStore } from '@/store/store';
import { unlockBgmInUserData } from '@/store/userDataReducer';
import localforage from 'localforage';
import { WebGAL } from '../WebGAL';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { WEBGAL_NONE } from '@/Core/constants';

/**
 * 播放一段bgm（支持双轨交叉淡入淡出、循环点、暂停/恢复）
 * @param sentence
 */
export const bgm = (sentence: ISentence): IPerform => {
  const url: string = sentence.content === WEBGAL_NONE ? '' : sentence.content;
  const name = getStringArgByKey(sentence, 'unlockname') ?? '';
  const series = getStringArgByKey(sentence, 'series') ?? 'default';
  const enter = Math.max(0, getNumberArgByKey(sentence, 'enter') ?? 0);
  const exit = Math.max(0, getNumberArgByKey(sentence, 'exit') ?? 0);
  const crossfade = getBooleanArgByKey(sentence, 'crossfade') ?? false;
  const loopStart = getNumberArgByKey(sentence, 'loopStart');
  const loopEnd = getNumberArgByKey(sentence, 'loopEnd');
  const pause = getBooleanArgByKey(sentence, 'pause') ?? false;
  const resume = getBooleanArgByKey(sentence, 'resume') ?? false;
  const volume = Math.max(0, Math.min(getNumberArgByKey(sentence, 'volume') ?? 100, 100));

  if (pause) {
    const prev = stageStateManager.getCalculationStageState().bgm;
    stageStateManager.setStage('bgm', {
      ...prev,
      paused: true,
      exit: exit || enter,
      enter: 0,
    });
    return createNonePerform({ isHoldOn: true });
  }

  if (resume) {
    const prev = stageStateManager.getCalculationStageState().bgm;
    stageStateManager.setStage('bgm', {
      ...prev,
      paused: false,
      enter,
      exit: 0,
    });
    return createNonePerform({ isHoldOn: true });
  }

  if (url !== '') {
    WebGAL.galleryManager.recordBgmUnlock(url);
  }
  if (name !== '') {
    webgalStore.dispatch(unlockBgmInUserData({ name, url, series }));
    const userDataState = webgalStore.getState().userData;
    localforage.setItem(WebGAL.gameKey, userDataState).then(() => {});
  }

  if (url === '' && enter === 0 && exit === 0) {
    stageStateManager.setStage('bgm', { src: '', enter: 0, exit: 0, volume, paused: false });
  } else {
    playBgm(url, enter, volume, {
      exit,
      crossfade,
      ...(loopStart !== null ? { loopStart } : {}),
      ...(loopEnd !== null ? { loopEnd } : {}),
    });
  }

  return createNonePerform({ isHoldOn: true });
};
