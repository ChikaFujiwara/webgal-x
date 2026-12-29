import styles from './backlog.module.scss';
import { CloseSmall, Return, VolumeNotice } from '@icon-park/react';
import { jumpFromBacklog } from '@/Core/controller/storage/jumpFromBacklog';
import { useDispatch, useSelector } from 'react-redux';
import { RootState, webgalStore } from '@/store/store';
import { setVisibility } from '@/store/GUIReducer';
import { logger } from '@/Core/util/logger';
import { ReactNode, TouchEvent as ReactTouchEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useTrans from '@/hooks/useTrans';
import { compileSentence, EnhancedNode } from '@/Stage/TextBox/TextBox';
import useSoundEffect from '@/hooks/useSoundEffect';
import { WebGAL } from '@/Core/WebGAL';
import { IBacklogItem } from '@/Core/Modules/backlog';
import { stopAuto } from '@/Core/controller/gamePlay/autoPlay';
import {
  isTouchDevice,
  suppressNextClick,
  SWIPE_CLOSE_HORIZONTAL_DOMINANCE,
  SWIPE_CLOSE_MIN_DISTANCE,
  toStageSwipeDelta,
} from '@/Core/util/touchGesture';

export function getBacklogDisplayText(backlog: IBacklogItem[], indexOfBacklog: number): string {
  const currState = backlog[indexOfBacklog]?.currentStageState;
  if (!currState) {
    return '';
  }
  const prevState = indexOfBacklog > 0 ? backlog[indexOfBacklog - 1]?.currentStageState : null;
  const isSameConcatChain =
    prevState !== null &&
    Boolean(prevState.currentDialogKey) &&
    prevState.currentDialogKey === currState.currentDialogKey &&
    currState.showText.startsWith(prevState.showText);

  if (!isSameConcatChain) {
    return currState.showText;
  }

  return currState.showText.slice(prevState.showText.length).replace(/^(\s*\|)+/, '');
}

const ANIMATED_ITEM_COUNT = 20;

export const Backlog = () => {
  const t = useTrans('gaming.');
  // logger.info('Backlog render');
  const { playSeEnter, playSeClick } = useSoundEffect();
  const GUIStore = useSelector((state: RootState) => state.GUI);
  const isBacklogOpen = GUIStore.showBacklog;
  const dispatch = useDispatch();
  const iconSize = '0.8em';
  const [indexHide, setIndexHide] = useState(false);
  const [isDisableScroll, setIsDisableScroll] = useState(false);
  const backlogRootRef = useRef<HTMLDivElement | null>(null);
  const swipeTrackRef = useRef<{
    x: number;
    y: number;
    axis: 'none' | 'horizontal' | 'vertical';
    fired: boolean;
  } | null>(null);

  const closeBacklog = useCallback(() => {
    playSeClick();
    dispatch(setVisibility({ component: 'showBacklog', visibility: false }));
    dispatch(setVisibility({ component: 'showTextBox', visibility: true }));
  }, [dispatch, playSeClick]);

  /* 左右滑动关闭回想：面板跟随手指位移，超过阈值后滑出并关闭 */
  const handleSwipeStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    const root = backlogRootRef.current;
    swipeTrackRef.current = null;
    if (!root) return;
    root.style.transition = 'none';
    if (!isBacklogOpen || !isTouchDevice() || e.touches.length !== 1) return;
    const touch = e.touches[0];
    swipeTrackRef.current = { x: touch.clientX, y: touch.clientY, axis: 'none', fired: false };
  };

  const handleSwipeMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    const track = swipeTrackRef.current;
    const root = backlogRootRef.current;
    if (!track || !root || track.fired || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const { dx, dy } = toStageSwipeDelta(touch.clientX - track.x, touch.clientY - track.y);
    if (track.axis === 'none' && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      // 先判定主轴，竖向滑动始终优先交给列表滚动
      track.axis = Math.abs(dx) >= Math.abs(dy) ? 'horizontal' : 'vertical';
    }
    if (track.axis !== 'horizontal') return;

    root.style.transform = `translate3d(${dx * 0.55}px, 0, 0)`;
    if (Math.abs(dx) >= SWIPE_CLOSE_MIN_DISTANCE && Math.abs(dx) > Math.abs(dy) * SWIPE_CLOSE_HORIZONTAL_DOMINANCE) {
      track.fired = true;
      suppressNextClick();
      root.style.transition = 'transform 0.26s ease-out';
      root.style.transform = `translate3d(${dx > 0 ? 100 : -100}%, 0, 0)`;
      closeBacklog();
    }
  };

  const handleSwipeEnd = () => {
    const track = swipeTrackRef.current;
    const root = backlogRootRef.current;
    swipeTrackRef.current = null;
    if (!root || track?.fired) return;
    // 未达阈值：回弹复位
    root.style.transition = 'transform 0.22s ease-out';
    root.style.transform = '';
  };

  let timeRef = useRef<ReturnType<typeof setTimeout>>();
  // 缓存一下vdom
  const backlogList = useMemo<any>(() => {
    if (!isBacklogOpen) {
      return [];
    }
    let backlogs = [];
    const backlog = WebGAL.backlogManager.getBacklog();
    const current_backlog_len = backlog.length;
    // logger.info('backlogList render');
    for (let i = 0; i < current_backlog_len; i++) {
      const indexOfBacklog = current_backlog_len - i - 1;
      const backlogItem = backlog[indexOfBacklog];
      const displayShowText = getBacklogDisplayText(backlog, indexOfBacklog);
      const showTextArray = compileSentence(displayShowText, 3, true, false);
      const showTextArray2 = showTextArray.map((line) => {
        return line.map((c) => {
          return c.reactNode;
        });
      });
      const showTextArrayReduced = mergeStringsAndKeepObjects(showTextArray2);
      const showTextElementList = showTextArrayReduced.map((line, index) => {
        return (
          <div key={`backlog-line-${index}`}>
            {line.map((e, index) => {
              if (e === '<br />') {
                return <br key={`br${index}`} />;
              } else {
                return e;
              }
            })}
          </div>
        );
      });
      const showNameArray = compileSentence(backlogItem.currentStageState.showName, 3, true);
      const showNameArray2 = showNameArray.map((line) => {
        return line.map((c) => {
          return c.reactNode;
        });
      });
      const showNameArrayReduced = mergeStringsAndKeepObjects(showNameArray2);
      const nameElementList = showNameArrayReduced.map((line, index) => {
        return (
          <div key={`backlog-line-${index}`}>
            {line.map((e, index) => {
              if (e === '<br />') {
                return <br key={`br${index}`} />;
              } else {
                return e;
              }
            })}
          </div>
        );
      });
      const animated = i < ANIMATED_ITEM_COUNT;
      const singleBacklogView = (
        <div
          className={animated ? styles.backlog_item : `${styles.backlog_item} ${styles.backlog_item_static}`}
          id={`backlog_item_${i}`}
          style={animated ? { animationDelay: `${20 * ((i - 1) % 20)}ms` } : undefined}
          key={'backlogItem' + backlogItem.currentStageState.showText + backlogItem.saveScene.currentSentenceId}
        >
          <div className={styles.backlog_func_area}>
            <div className={styles.backlog_item_button_list}>
              <div
                onClick={(e) => {
                  playSeClick();
                  jumpFromBacklog(indexOfBacklog);
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onMouseEnter={playSeEnter}
                className={styles.backlog_item_button_element}
              >
                <Return theme="outline" size={iconSize} fill="#ffffff" strokeWidth={3} />
              </div>
              {backlogItem.currentStageState.vocal ? (
                <div
                  onClick={() => {
                    playSeClick();
                    // 暂停所有 backlog 语音（包括当前；后续会重置并播放当前）
                    document.querySelectorAll('[id^="backlog_audio_play_element_"]').forEach((audio: any) => {
                      audio.pause();
                      audio.currentTime = 0;
                    });
                    // 暂停游戏内正在播放的语音，避免与 backlog 语音混合
                    const currentVocal = document.getElementById('currentVocal') as HTMLAudioElement | null;
                    if (currentVocal) {
                      currentVocal.pause();
                      currentVocal.currentTime = 0;
                    }
                    // 卸载 vocal-play perform，避免其 blockingAuto 阻塞自动播放
                    WebGAL.gameplay.performController.unmountPerform('vocal-play', true);
                    // 获取到播放 backlog 语音的元素
                    const backlog_audio_element: any = document.getElementById(
                      'backlog_audio_play_element_' + indexOfBacklog,
                    );
                    if (backlog_audio_element) {
                      backlog_audio_element.currentTime = 0;
                      const userDataStore = webgalStore.getState().userData;
                      const mainVol = userDataStore.optionData.volumeMain;
                      backlog_audio_element.volume = mainVol * 0.01 * userDataStore.optionData.vocalVolume * 0.01;
                      backlog_audio_element?.play();
                    }
                  }}
                  onMouseEnter={playSeEnter}
                  className={styles.backlog_item_button_element}
                >
                  <VolumeNotice theme="outline" size={iconSize} fill="#ffffff" strokeWidth={3} />
                </div>
              ) : null}
            </div>
            <div className={styles.backlog_item_content_name}>{nameElementList}</div>
          </div>
          <div className={styles.backlog_item_content}>
            <span className={styles.backlog_item_content_text}>{showTextElementList}</span>
          </div>
          <audio
            id={'backlog_audio_play_element_' + indexOfBacklog}
            preload="none"
            src={backlogItem.currentStageState.vocal}
          />
        </div>
      );
      backlogs.push(singleBacklogView);
    }
    return backlogs;
  }, [
    WebGAL.backlogManager.getBacklog()[WebGAL.backlogManager.getBacklog().length - 1]?.saveScene?.currentSentenceId ??
      0,
    WebGAL.backlogManager.getBacklog().length,
    isBacklogOpen,
  ]);
  useEffect(() => {
    /* 切换为展示历史记录时触发 */
    if (GUIStore.showBacklog) {
      stopAuto();
      // 清除上一次左右滑动残留的位移
      if (backlogRootRef.current) {
        backlogRootRef.current.style.transition = '';
        backlogRootRef.current.style.transform = '';
      }
      // logger.info('展示backlog');
      // 立即清除 防止来回滚动时可能导致的错乱
      if (timeRef.current) {
        clearTimeout(timeRef.current);
      }
      // setIsDisableScroll(false);
      // 重新把index调回正数
      setIndexHide(false);
      // 向上滑动触发回想时会带着backlog一起滑一下 我也不知道为什么，可能是我的鼠标问题 所以先ban掉滚动
      setIsDisableScroll(true);
      // nextTick开启滚动
      setTimeout(() => {
        setIsDisableScroll(false);
      }, 0);
    } else {
      /* 隐藏历史记录触发 */
      // 这里是为了让backlog的z-index降低
      timeRef.current = setTimeout(() => {
        setIndexHide(true);
        // setIsDisableScroll(false);
        // setIsDisableScroll(true);
        timeRef.current = undefined;
        // 700是和动画一样的延时 保险起见多个80ms
        // 不加也没啥 问题不大
      }, 700 + 80);
    }
  }, [GUIStore.showBacklog]);
  return (
    <>
      {
        // ${indexHide ? styles.Backlog_main_out_IndexHide : ''}
        <div
          ref={backlogRootRef}
          onTouchStart={handleSwipeStart}
          onTouchMove={handleSwipeMove}
          onTouchEnd={handleSwipeEnd}
          onTouchCancel={handleSwipeEnd}
          className={`
          ${GUIStore.showBacklog ? styles.Backlog_main : styles.Backlog_main_out}
          ${indexHide ? styles.Backlog_main_out_IndexHide : ''}
          `}
        >
          <div className={styles.backlog_top}>
            <CloseSmall
              className={styles.backlog_top_icon}
              onClick={closeBacklog}
              onMouseEnter={playSeEnter}
              theme="outline"
              size="4em"
              fill="#ffffff"
              strokeWidth={3}
            />
            <div
              className={styles.backlog_title}
              onClick={() => {
                logger.info('Rua! Testing');
              }}
            >
              {t('buttons.backlog')}
            </div>
          </div>
          {GUIStore.showBacklog && (
            <div className={`${styles.backlog_content} ${isDisableScroll ? styles.Backlog_main_DisableScroll : ''}`}>
              {backlogList}
            </div>
          )}
        </div>
      }
    </>
  );
};

export function mergeStringsAndKeepObjects(arr: ReactNode[]): ReactNode[][] {
  let result = [];
  let currentString = '';

  // eslint-disable-next-line @typescript-eslint/prefer-for-of
  for (let i = 0; i < arr.length; i++) {
    const currentItem = arr[i];

    if (typeof currentItem === 'string') {
      currentString += currentItem;
    } else {
      if (currentString !== '') {
        result.push(currentString);
        currentString = '';
      }
      result.push(currentItem);
    }
  }

  if (currentString !== '') {
    result.push(currentString);
  }

  return result as ReactNode[][];
}
