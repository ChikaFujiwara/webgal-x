import { ISentence } from '@/Core/controller/scene/sceneInterface';
import { IPerform } from '@/Core/Modules/perform/performInterface';
import React, { useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom';
import styles from '@/Stage/FullScreenPerform/fullScreenPerform.module.scss';
import { webgalStore } from '@/store/store';
import { getRandomPerformName } from '@/Core/Modules/perform/performController';
import { getBooleanArgByKey } from '@/Core/util/getSentenceArg';
import { WebGAL } from '@/Core/WebGAL';
import { bgmController } from '@/Core/controller/stage/bgmController';

function VideoPlayerView(props: { src: string; skipOff: boolean; onSkip: () => void }) {
  const [dim, setDim] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (props.skipOff) return;
    const wake = () => {
      setDim(false);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setDim(true), 3000);
    };
    wake();
    const events = ['pointermove', 'mousemove', 'touchstart'] as const;
    events.forEach((ev) => window.addEventListener(ev, wake, { passive: true }));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        WebGAL.gameplay.suppressPanicUntil = Date.now() + 400;
        props.onSkip();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      events.forEach((ev) => window.removeEventListener(ev, wake));
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [props.skipOff, props.onSkip]);

  return (
    <div className={styles.videoContainer}>
      <video className={styles.fullScreen_video} id="playVideoElement" src={props.src} autoPlay playsInline />
      {!props.skipOff && (
        <button
          type="button"
          className={`${styles.videoSkipBtn} ${dim ? styles.videoSkipBtnDim : ''}`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            props.onSkip();
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          跳过影片 ⏭
        </button>
      )}
    </div>
  );
}

/**
 * 播放一段视频
 * @param sentence
 */
export const playVideo = (sentence: ISentence): IPerform => {
  const userDataState = webgalStore.getState().userData;
  const mainVol = userDataState.optionData.volumeMain;
  const vocalVol = mainVol * 0.01 * userDataState.optionData.vocalVolume * 0.01;
  const bgmVol = mainVol * 0.01 * userDataState.optionData.bgmVolume * 0.01;
  const performInitName: string = getRandomPerformName();

  const blockingNextFlag = getBooleanArgByKey(sentence, 'skipOff') ?? false;
  let isOver = false;
  let skipVideo = () => {};
  const restoreVolumeAndUnmount = () => {
    isOver = true;
    WebGAL.events.fullscreenDbClick.off(skipVideo);
    /**
     * 恢复音量
     */
    bgmController.setExternalMute('play-video', false);
    const vocalElement: any = document.getElementById('currentVocal');
    if (vocalElement) {
      vocalElement.volume = vocalVol.toString();
    }
    // eslint-disable-next-line react/no-deprecated
    ReactDOM.render(<div />, document.getElementById('videoContainer'));
  };
  const endPerform = () => {
    if (isOver) return;
    isOver = true;
    WebGAL.gameplay.performController.unmountPerform(performInitName);
  };
  skipVideo = () => {
    endPerform();
  };
  return {
    performName: performInitName,
    duration: 1000 * 60 * 60,
    isHoldOn: false,
    startFunction: () => {
      // eslint-disable-next-line react/no-deprecated
      ReactDOM.render(
        <VideoPlayerView src={sentence.content} skipOff={blockingNextFlag} onSkip={skipVideo} />,
        document.getElementById('videoContainer'),
        // 挂载完成后再操作视频元素，不依赖固定延时猜测 DOM 是否就绪。
        () => {
          if (isOver) return;
          const VocalControl: any = document.getElementById('playVideoElement');
          if (VocalControl !== null) {
            VocalControl.currentTime = 0;
            VocalControl.volume = bgmVol;
            /**
             * 把bgm和语音的音量设为0
             */
            bgmController.setExternalMute('play-video', true);
            const vocalElement: any = document.getElementById('currentVocal');
            if (vocalElement) {
              vocalElement.volume = '0';
            }

            VocalControl.addEventListener('error', () => endPerform());
            VocalControl.addEventListener('ended', () => endPerform());
            VocalControl.play().catch(() => endPerform());
            if (!blockingNextFlag) {
              WebGAL.events.fullscreenDbClick.on(skipVideo);
            }
          }
        },
      );
    },
    stopFunction: restoreVolumeAndUnmount,
    blockingNext: () => blockingNextFlag,
    blockingAuto: () => !isOver,
    goNextWhenOver: true,
  };
};
