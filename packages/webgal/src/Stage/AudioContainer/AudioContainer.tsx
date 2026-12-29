import { useSelector } from 'react-redux';
import { RootState } from '@/store/store';
import { useEffect, useRef } from 'react';
import { logger } from '@/Core/util/logger';
import { useStageState } from '@/hooks/useStageState';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { bgmController } from '@/Core/controller/stage/bgmController';
import { soundEffectManager } from '@/Core/controller/stage/soundEffectManager';

export const AudioContainer = () => {
  const stageStore = useStageState();
  const titleBgm = useSelector((webgalStore: RootState) => webgalStore.GUI.titleBgm);
  const isShowTitle = useSelector((webgalStore: RootState) => webgalStore.GUI.showTitle);
  const userDataState = useSelector((state: RootState) => state.userData);
  const bgmHostRef = useRef<HTMLDivElement | null>(null);
  const mainVol = Number.isFinite(userDataState.optionData.volumeMain) ? userDataState.optionData.volumeMain : 100;
  const vocalBaseVol = mainVol * 0.01 * userDataState.optionData.vocalVolume * 0.01;
  const vocalVol = vocalBaseVol * stageStore.vocalVolume * 0.01;
  const bgmOptVol = Number.isFinite(userDataState.optionData.bgmVolume) ? userDataState.optionData.bgmVolume : 25;
  const stageBgmVol = Number.isFinite(stageStore.bgm?.volume) ? stageStore.bgm.volume : 100;
  const bgmVol = mainVol * 0.01 * bgmOptVol * 0.01 * stageBgmVol * 0.01;
  const bgmEnter = stageStore.bgm.enter;
  const bgmExit = stageStore.bgm.exit ?? 0;
  const bgmCrossfade = stageStore.bgm.crossfade ?? false;
  const bgmLoopStart = stageStore.bgm.loopStart;
  const bgmLoopEnd = stageStore.bgm.loopEnd;
  const bgmPaused = stageStore.bgm.paused ?? false;
  const uiSoundEffects = stageStore.uiSe;
  const seVolPercent = userDataState.optionData?.seVolume ?? 100;
  const seVol = mainVol * 0.01 * seVolPercent * 0.01;
  const uiSeVol = mainVol * 0.01 * (userDataState.optionData.uiSeVolume ?? 50) * 0.01;
  const isEnterGame = useSelector((state: RootState) => state.GUI.isEnterGame);

  const effectiveBgmSrc = isShowTitle ? titleBgm : stageStore.bgm.src;
  const effectiveIsEnterGame = isEnterGame || !isShowTitle;

  useEffect(() => {
    bgmController.attachHost(bgmHostRef.current);
    return () => {
      bgmController.attachHost(null);
    };
  }, []);

  useEffect(() => {
    const isFadeOutOnly = !isShowTitle && bgmEnter < 0;
    bgmController.apply(
      {
        src: isFadeOutOnly ? '' : effectiveBgmSrc,
        targetVolume: bgmVol,
        enterMs: isFadeOutOnly ? 0 : Math.max(0, bgmEnter),
        exitMs: isFadeOutOnly ? Math.abs(bgmEnter) : Math.max(0, bgmExit),
        crossfade: bgmCrossfade,
        loopStart: bgmLoopStart,
        loopEnd: bgmLoopEnd,
        paused: isShowTitle ? false : bgmPaused,
        isEnterGame: effectiveIsEnterGame,
      },
      () => {
        if (isFadeOutOnly) {
          stageStateManager.setStageAndCommit('bgm', { src: '', enter: 0, exit: 0, volume: 100, paused: false });
        }
      },
    );
  }, [
    isShowTitle,
    titleBgm,
    effectiveBgmSrc,
    bgmEnter,
    bgmExit,
    bgmCrossfade,
    bgmLoopStart,
    bgmLoopEnd,
    bgmPaused,
    effectiveIsEnterGame,
  ]);

  useEffect(() => {
    bgmController.updateVolume(bgmVol);
    logger.debug(`设置背景音量：${bgmVol}`);
  }, [bgmVol]);

  useEffect(() => {
    logger.debug(`设置语音音量：${vocalVol}`);
    const vocalElement: any = document.getElementById('currentVocal');
    if (vocalElement) {
      vocalElement.volume = vocalVol.toString();
    }
  }, [vocalVol, stageStore.playVocal]);

  useEffect(() => {
    if (uiSoundEffects === '') return;
    const uiSeAudioElement = document.createElement('audio');
    uiSeAudioElement.src = uiSoundEffects;
    uiSeAudioElement.loop = false;
    if (!isNaN(uiSeVol)) {
      uiSeAudioElement.volume = uiSeVol;
    } else {
      logger.error('UI SE Vol is NaN');
      uiSeAudioElement.volume = isNaN(seVol) ? mainVol / 100 : seVol / 100;
    }
    uiSeAudioElement.play().catch(() => {});
    uiSeAudioElement.addEventListener('ended', () => {
      uiSeAudioElement.remove();
    });
    stageStateManager.setStageAndCommit('uiSe', '');
  }, [uiSoundEffects]);

  useEffect(() => {
    soundEffectManager.updateVolumes(mainVol, seVolPercent);
    logger.debug(`设置音效音量: ${seVol}`);
  }, [mainVol, seVolPercent, seVol]);

  useEffect(() => {
    logger.debug(`设置用户界面音效音量: ${uiSeVol}`);
  }, [uiSeVol]);

  return (
    <div>
      {/* bgmController mounts the live active <audio id="currentBgm"> element here */}
      <div id="bgmAudioHost" ref={bgmHostRef} style={{ display: 'none' }} />
      <audio key={stageStore.playVocal} id="currentVocal" src={stageStore.playVocal} />
    </div>
  );
};
