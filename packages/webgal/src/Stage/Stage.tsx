import React, { FC, useCallback, useEffect, useRef, useState } from 'react';
import styles from './stage.module.scss';
import { TextBox } from './TextBox/TextBox';
import { AudioContainer } from './AudioContainer/AudioContainer';
import { FullScreenPerform } from './FullScreenPerform/FullScreenPerform';
import { nextSentence } from '@/Core/controller/gamePlay/nextSentence';
import {
  FAST_STOP_EVENT,
  ISkipSegmentResult,
  SKIP_TOAST_EVENT,
  startFast,
  stopAll,
  stopFast,
} from '@/Core/controller/gamePlay/fastSkip';
import useTrans from '@/hooks/useTrans';
import { useDispatch, useSelector } from 'react-redux';
import { RootState, webgalStore } from '@/store/store';
import { setVisibility } from '@/store/GUIReducer';
import { TextBoxFilm } from '@/Stage/TextBox/TextBoxFilm';
import { useHotkey } from '@/hooks/useHotkey';
import { useSwipeToOpenBacklog } from '@/hooks/useSwipeToOpenBacklog';
import { isNextClickSuppressed } from '@/Core/util/touchGesture';
import IntroContainer from '@/Stage/introContainer/IntroContainer';
import { isIOS, isMobile } from '@/Core/initializeScript';
import { WebGAL } from '@/Core/WebGAL';
import { IGuiState } from '@/store/guiInterface';
import { IStageState } from '@/Core/Modules/stage/stageInterface';
import { useStageState } from '@/hooks/useStageState';
import { changeScene } from '@/Core/controller/scene/changeScene';
import { jmp } from '@/Core/gameScripts/label/jmp';
import useSoundEffect from '@/hooks/useSoundEffect';
import { stageStateManager } from '@/Core/Modules/stage/stageStateManager';
import { getDialogSegments } from '@/Core/Modules/stage/dialogText';
import { IReturnDialogSnapshot } from '@/Core/Modules/scene';
// import OldStage from '@/Components/Stage/OldStage/OldStage';

let timeoutEventHandle: ReturnType<typeof setTimeout> | null = null;
// 视为“未移动”的最小移动阈值（像素^2），例如 4px -> 16
const MOVE_THRESHOLD_SQ = 16;
const LONG_PRESS_DELAY_MS = 350;
const LONG_PRESS_MOVE_TOLERANCE_SQ = 12 * 12;
const LONG_PRESS_CLICK_SUPPRESS_MS = 400;
let lastMouseX = 0;
let lastMouseY = 0;
let hasLastMousePos = false;

function isGameActiveForLongPress(): boolean {
  const gui = webgalStore.getState().GUI;
  return (
    !gui.showTitle &&
    !gui.showMenuPanel &&
    !gui.showBacklog &&
    !gui.showFlowchart &&
    !gui.showExtra &&
    !gui.showPanicOverlay &&
    !gui.showGlobalDialog &&
    gui.showTextBox
  );
}

/**
 * 检查并更新控制可见性
 * @param event 鼠标移动事件
 * @param stageState 场景状态
 * @param GUIState GUI状态
 * @param dispatch Redux dispatch函数
 */
// eslint-disable-next-line max-params
function updateControlsVisibility(
  event: React.MouseEvent,
  stageState: IStageState,
  GUIState: IGuiState,
  dispatch: ReturnType<typeof useDispatch>,
) {
  // 新逻辑：超过阈值的鼠标移动立刻显示，2s 无操作后隐藏（未锁定时）
  const { clientX, clientY } = event;
  let movedEnough = false;
  if (!hasLastMousePos) {
    movedEnough = true; // 第一次移动视为足够
    hasLastMousePos = true;
  } else {
    const dx = clientX - lastMouseX;
    const dy = clientY - lastMouseY;
    movedEnough = dx * dx + dy * dy >= MOVE_THRESHOLD_SQ;
  }
  lastMouseX = clientX;
  lastMouseY = clientY;

  if (!movedEnough) {
    // 微小移动，视为无操作，不重置计时器
    return;
  }

  if (timeoutEventHandle) {
    clearTimeout(timeoutEventHandle);
  }

  if (!GUIState.controlsVisibility) {
    dispatch(setVisibility({ component: 'controlsVisibility', visibility: true }));
  }

  timeoutEventHandle = setTimeout(() => {
    if (!webgalStore.getState().GUI.showControls) {
      dispatch(setVisibility({ component: 'controlsVisibility', visibility: false }));
    }
  }, 2000);
}

interface ISkipToastState {
  statusText: string;
  title?: string;
  summary?: string;
  durationMs: number;
}

export const Stage: FC = () => {
  const stageState = useStageState();
  const GUIState = useSelector((state: RootState) => state.GUI);
  const dispatch = useDispatch();
  const { playSeClick } = useSoundEffect();
  const fullScreenClickRef = useRef<HTMLDivElement | null>(null);
  const tGaming = useTrans('gaming.');
  const [skipToast, setSkipToast] = useState<ISkipToastState | null>(null);
  const [isHoveringSkipToast, setIsHoveringSkipToast] = useState(false);
  const skipToastRemainingRef = useRef(0);
  const skipToastTimerStartRef = useRef(0);
  const [isLongPressFast, setIsLongPressFast] = useState(false);
  const activePointersRef = useRef<Set<number>>(new Set());
  const longPressPointerIdRef = useRef<number | null>(null);
  const longPressStartPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isLongPressFastActiveRef = useRef(false);
  const suppressNextClickUntilRef = useRef(0);
  const lastTextScrollAtRef = useRef(0);
  const pointerTrackRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    scrollEl: HTMLElement | null;
    startScrollTop: number;
    onScrollbar: boolean;
    dragged: boolean;
  } | null>(null);

  const endLongPress = useCallback((suppressClickIfActive: boolean) => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressPointerIdRef.current = null;
    if (isLongPressFastActiveRef.current) {
      isLongPressFastActiveRef.current = false;
      setIsLongPressFast(false);
      stopFast();
      if (suppressClickIfActive) {
        suppressNextClickUntilRef.current = Date.now() + LONG_PRESS_CLICK_SUPPRESS_MS;
      }
    }
  }, []);

  useEffect(() => {
    const onFastStop = () => {
      if (longPressTimerRef.current !== null) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
      if (isLongPressFastActiveRef.current) {
        isLongPressFastActiveRef.current = false;
        setIsLongPressFast(false);
        longPressPointerIdRef.current = null;
        suppressNextClickUntilRef.current = Date.now() + LONG_PRESS_CLICK_SUPPRESS_MS;
      }
    };
    window.addEventListener(FAST_STOP_EVENT, onFastStop);
    return () => window.removeEventListener(FAST_STOP_EVENT, onFastStop);
  }, []);

  useEffect(() => {
    const onDocumentScrollCapture = (ev: Event) => {
      const target = ev.target as HTMLElement | null;
      if (target?.getAttribute?.('data-wg-text-scroll') === 'true') {
        lastTextScrollAtRef.current = Date.now();
        if (longPressTimerRef.current !== null) {
          clearTimeout(longPressTimerRef.current);
          longPressTimerRef.current = null;
          longPressPointerIdRef.current = null;
        }
        if (pointerTrackRef.current) {
          pointerTrackRef.current.dragged = true;
        }
      }
    };
    document.addEventListener('scroll', onDocumentScrollCapture, true);
    return () => document.removeEventListener('scroll', onDocumentScrollCapture, true);
  }, []);

  useEffect(() => {
    const onWindowPointerDown = (e: PointerEvent) => {
      if (!isMobile) return;
      activePointersRef.current.add(e.pointerId);
      if (activePointersRef.current.size > 1) {
        endLongPress(true);
      }
    };

    const onWindowPointerMove = (e: PointerEvent) => {
      if (pointerTrackRef.current && pointerTrackRef.current.pointerId === e.pointerId) {
        const track = pointerTrackRef.current;
        const dx = e.clientX - track.x;
        const dy = e.clientY - track.y;
        if (
          dx * dx + dy * dy > 64 ||
          (track.scrollEl && Math.abs(track.scrollEl.scrollTop - track.startScrollTop) > 1)
        ) {
          track.dragged = true;
        }
      }
      if (!isMobile || e.pointerId !== longPressPointerIdRef.current || longPressTimerRef.current === null) {
        return;
      }
      const dx = e.clientX - longPressStartPosRef.current.x;
      const dy = e.clientY - longPressStartPosRef.current.y;
      if (dx * dx + dy * dy > LONG_PRESS_MOVE_TOLERANCE_SQ) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
        longPressPointerIdRef.current = null;
      }
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      if (pointerTrackRef.current && pointerTrackRef.current.pointerId === e.pointerId) {
        const track = pointerTrackRef.current;
        if (
          track.onScrollbar ||
          track.dragged ||
          (track.scrollEl && Math.abs(track.scrollEl.scrollTop - track.startScrollTop) > 1)
        ) {
          suppressNextClickUntilRef.current = Date.now() + 300;
        }
        pointerTrackRef.current = null;
      }
      if (!isMobile) return;
      activePointersRef.current.delete(e.pointerId);
      if (e.pointerId === longPressPointerIdRef.current) {
        endLongPress(true);
      }
    };

    const onWindowPointerCancel = (e: PointerEvent) => {
      if (pointerTrackRef.current && pointerTrackRef.current.pointerId === e.pointerId) {
        const track = pointerTrackRef.current;
        if (
          track.onScrollbar ||
          track.dragged ||
          (track.scrollEl && Math.abs(track.scrollEl.scrollTop - track.startScrollTop) > 1)
        ) {
          suppressNextClickUntilRef.current = Date.now() + 300;
        }
        pointerTrackRef.current = null;
      }
      if (!isMobile) return;
      activePointersRef.current.delete(e.pointerId);
      if (e.pointerId === longPressPointerIdRef.current) {
        endLongPress(false);
      }
    };

    const onWindowBlur = () => {
      pointerTrackRef.current = null;
      if (!isMobile) return;
      activePointersRef.current.clear();
      endLongPress(false);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        pointerTrackRef.current = null;
        if (isMobile) {
          activePointersRef.current.clear();
          endLongPress(false);
        }
      }
    };

    window.addEventListener('pointerdown', onWindowPointerDown, true);
    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.removeEventListener('pointerdown', onWindowPointerDown, true);
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      pointerTrackRef.current = null;
      if (isMobile) {
        activePointersRef.current.clear();
        endLongPress(false);
      }
    };
  }, [endLongPress]);

  useEffect(() => {
    if (!isGameActiveForLongPress()) {
      endLongPress(false);
    }
  }, [
    GUIState.showTitle,
    GUIState.showMenuPanel,
    GUIState.showBacklog,
    GUIState.showFlowchart,
    GUIState.showExtra,
    GUIState.showPanicOverlay,
    GUIState.showGlobalDialog,
    GUIState.showTextBox,
    endLongPress,
  ]);

  useHotkey();
  // 竖屏与移动端横屏：下滑唤出回想
  useSwipeToOpenBacklog();

  useEffect(() => {
    const onSkipToast = (ev: Event) => {
      const detail = (ev as CustomEvent<ISkipSegmentResult>).detail;
      if (!detail) return;

      let statusText = '';
      if (detail.reason === 'already_unread') {
        statusText = tGaming('skipToast.alreadyUnread') || '当前已是未读剧情';
      } else if (detail.skipped === 0 && detail.reason === 'link') {
        statusText = tGaming('skipToast.link') || '已到达超链接';
      } else if (detail.skipped > 0) {
        const suffix =
          detail.reason === 'choice'
            ? tGaming('skipToast.choice') || '已到达选择枝'
            : detail.reason === 'link'
              ? tGaming('skipToast.link') || '已到达超链接'
              : detail.reason === 'scene_end'
                ? tGaming('skipToast.sceneEnd') || '已跳过本段已读剧情'
                : detail.reason === 'blocked'
                  ? tGaming('skipToast.blocked') || '已到达不可跳过演出'
                  : tGaming('skipToast.unread') || '已到达未读剧情';
        statusText = `${tGaming('skipToast.prefix') || '已跳过'} ${detail.skipped} ${tGaming('skipToast.unit') || '句'} · ${suffix}`;
      }
      if (!statusText) return;

      const title = detail.reason === 'already_unread' ? undefined : detail.sceneTitle?.trim() || undefined;
      const summary = detail.reason === 'already_unread' ? undefined : detail.sceneSummary?.trim() || undefined;
      const durationMs = summary
        ? Math.min(10000, Math.max(4500, 3000 + summary.length * 60))
        : title
          ? 3500
          : 1800;

      skipToastRemainingRef.current = durationMs;
      skipToastTimerStartRef.current = Date.now();
      setIsHoveringSkipToast(false);
      setSkipToast({ statusText, title, summary, durationMs });
    };
    window.addEventListener(SKIP_TOAST_EVENT, onSkipToast);
    return () => {
      window.removeEventListener(SKIP_TOAST_EVENT, onSkipToast);
    };
  }, [tGaming]);

  useEffect(() => {
    if (!skipToast || isHoveringSkipToast) return;
    const waitMs = Math.max(120, skipToastRemainingRef.current || skipToast.durationMs);
    skipToastTimerStartRef.current = Date.now();
    const timer = setTimeout(() => {
      setSkipToast(null);
      setIsHoveringSkipToast(false);
    }, waitMs);
    return () => clearTimeout(timer);
  }, [skipToast, isHoveringSkipToast]);

  useEffect(() => {
    if (GUIState.showTitle) {
      setSkipToast(null);
      setIsHoveringSkipToast(false);
    }
  }, [GUIState.showTitle]);

  const findInlineLinkTarget = useCallback(
    (clientX: number, clientY: number): string | null => {
      if (!GUIState.showTextBox || stageState.enableFilm !== '' || stageState.isDisableTextbox) {
        return null;
      }
      const chooseContainer = document.getElementById('chooseContainer');
      if (chooseContainer && chooseContainer.textContent && chooseContainer.textContent.trim().length > 0) {
        return null;
      }
      const textbox = document.getElementById('textBoxMain');
      if (!textbox) return null;
      const hitElements = document.elementsFromPoint(clientX, clientY);
      for (const el of hitElements) {
        if (!textbox.contains(el)) continue;
        const linkEl = (el as HTMLElement).closest?.('[data-wg-link]') as HTMLElement | null;
        if (linkEl && textbox.contains(linkEl)) {
          const target = linkEl.getAttribute('data-wg-link')?.trim();
          if (target) return target;
        }
      }
      return null;
    },
    [GUIState.showTextBox, stageState.enableFilm, stageState.isDisableTextbox],
  );

  const setHoveredInlineLink = useCallback((target: string | null) => {
    const textbox = document.getElementById('textBoxMain');
    if (textbox) {
      textbox.querySelectorAll('[data-wg-link]').forEach((el) => {
        const val = el.getAttribute('data-wg-link')?.trim() || '';
        el.classList.toggle('wg-inline-link-hover', Boolean(target && val === target));
      });
      textbox.style.cursor = target ? 'pointer' : '';
    }
    if (fullScreenClickRef.current) {
      fullScreenClickRef.current.style.cursor = target ? 'pointer' : '';
    }
  }, []);

  useEffect(() => {
    return () => {
      setHoveredInlineLink(null);
    };
  }, [stageState.currentDialogKey, setHoveredInlineLink]);

  const chapterName = String(stageState.GameVar?._wg_chapter ?? '').trim();
  const blogTitle = String(stageState.GameVar?._wg_blog ?? '').trim();
  const sceneStackDepth = WebGAL.sceneManager.sceneData.sceneStack.filter(
    (item) => !item.sceneName.startsWith('sys_'),
  ).length;
  const rawVarLevel = Number(stageState.GameVar?._wg_level ?? 0);
  const blogLevel = Number.isFinite(rawVarLevel) && rawVarLevel > 0 ? Math.max(sceneStackDepth, rawVarLevel) : sceneStackDepth;
  const showTopHud =
    !GUIState.showTitle &&
    GUIState.showTextBox &&
    !stageState.isDisableTextbox &&
    stageState.enableFilm === '' &&
    Boolean(chapterName || blogTitle || blogLevel > 0);

  const surfaceHandlers: React.HTMLAttributes<HTMLDivElement> = {
    onPointerDown: (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const inTextbox = Boolean((e.target as HTMLElement | null)?.closest?.('#textBoxMain'));
      const scrollEl = inTextbox
        ? (document.querySelector('#textBoxMain [data-wg-text-scroll="true"]') as HTMLElement | null)
        : null;
      let onScrollbar = false;
      if (scrollEl) {
        const rect = scrollEl.getBoundingClientRect();
        const sbW = scrollEl.offsetWidth - scrollEl.clientWidth;
        onScrollbar = sbW > 0 && e.clientX >= rect.left + scrollEl.clientWidth && e.clientX <= rect.right;
      }
      pointerTrackRef.current = {
        pointerId: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        scrollEl,
        startScrollTop: scrollEl ? scrollEl.scrollTop : 0,
        onScrollbar,
        dragged: false,
      };
      if (onScrollbar) return;

      if (!isMobile) return;
      if (!e.isPrimary) return;
      if (activePointersRef.current.size > 1) return;
      if (!isGameActiveForLongPress() || WebGAL.gameplay.performController.hasBlockingNextPerform()) return;

      if (longPressTimerRef.current !== null) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }

      const pointerId = e.pointerId;
      longPressPointerIdRef.current = pointerId;
      longPressStartPosRef.current = { x: e.clientX, y: e.clientY };
      longPressTimerRef.current = setTimeout(() => {
        longPressTimerRef.current = null;
        if (
          longPressPointerIdRef.current !== pointerId ||
          !isGameActiveForLongPress() ||
          WebGAL.gameplay.performController.hasBlockingNextPerform()
        ) {
          return;
        }
        isLongPressFastActiveRef.current = true;
        setIsLongPressFast(true);
        stopAll();
        startFast(true);
      }, LONG_PRESS_DELAY_MS);
    },
    onContextMenu: (e) => {
      if (isMobile) e.preventDefault();
    },
    onClick: (e) => {
      if (isLongPressFastActiveRef.current) {
        return;
      }
      // 刚刚由触摸手势（竖向滑动唤出回想 / 左右滑动关闭回想）触发，忽略补发的 click
      if (isNextClickSuppressed()) {
        return;
      }
      if (Date.now() < suppressNextClickUntilRef.current) {
        suppressNextClickUntilRef.current = 0;
        return;
      }
      if (Date.now() - lastTextScrollAtRef.current < 220) {
        return;
      }
      // 如果文本框没有显示，则显示文本框
      if (!GUIState.showTextBox) {
        dispatch(setVisibility({ component: 'showTextBox', visibility: true }));
        return;
      }
      const inlineLinkTarget = findInlineLinkTarget(e.clientX, e.clientY);
      if (inlineLinkTarget) {
        setHoveredInlineLink(null);
        // Allow static plugins (e.g., glossary / reference popups) to intercept prefixed inline links
        // without advancing dialogue or triggering scene/label navigation.
        if (/^(?:glossary|plugin):/i.test(inlineLinkTarget)) {
          stopAll();
          playSeClick();
          window.dispatchEvent(
            new CustomEvent('webgal:inline-link', {
              detail: { link: inlineLinkTarget, clientX: e.clientX, clientY: e.clientY },
            }),
          );
          return;
        }
        stopAll();
        playSeClick();
        if (/(?<!\\)\./.test(inlineLinkTarget)) {
          WebGAL.sceneManager.clearPendingInlineLinkReturn();
          WebGAL.sceneManager.setActiveReturnDialog(null);
          changeScene(inlineLinkTarget, inlineLinkTarget);
        } else {
          const calcState = stageStateManager.getCalculationStageState();
          const returnDialog: IReturnDialogSnapshot | null = calcState.showText
            ? {
                showText: calcState.showText,
                showName: calcState.showName,
                currentDialogSegments: [...getDialogSegments(calcState)],
                showTextSize: calcState.showTextSize,
                isRead: calcState.isRead,
              }
            : null;
          WebGAL.sceneManager.setPendingInlineLinkReturn(returnDialog);
          try {
            jmp(inlineLinkTarget, true);
          } finally {
            WebGAL.sceneManager.clearPendingInlineLinkReturn();
          }
        }
        return;
      }
      stopAll();
      nextSentence();
    },
    onDoubleClick: () => {
      WebGAL.events.fullscreenDbClick.emit();
    },
    onMouseMove: (e) => {
      setHoveredInlineLink(findInlineLinkTarget(e.clientX, e.clientY));
      if (!GUIState.showControls) {
        updateControlsVisibility(e, stageState, GUIState, dispatch);
      }
    },
    onMouseLeave: () => setHoveredInlineLink(null),
  };

  return (
    <div className={styles.MainStage_main}>
      {showTopHud && (
        <div id="wgTopHud" className={styles.topHud}>
          <div className={styles.topHudBadge}>
            <span className={styles.topHudTag}>CHAPTER</span>
            <span className={styles.topHudText}>{chapterName || '—'}</span>
          </div>
          <div className={styles.topHudBadge}>
            <span className={styles.topHudTag}>LEVEL {blogLevel}</span>
            <span className={styles.topHudText}>{blogLevel > 0 && blogTitle ? blogTitle : 'ROOT'}</span>
          </div>
        </div>
      )}
      {isLongPressFast && (
        <div className={styles.longPressFastBadge}>⏩ {tGaming('buttons.forward') || '快进'}</div>
      )}
      {skipToast && !skipToast.title && !skipToast.summary && (
        <div className={styles.skipToast}>{skipToast.statusText}</div>
      )}
      {skipToast && (skipToast.title || skipToast.summary) && (
        <div
          className={styles.skipToastCard}
          data-wg-gesture-ignore="true"
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onMouseEnter={() => {
            const elapsed = Date.now() - skipToastTimerStartRef.current;
            const remaining = skipToastRemainingRef.current - elapsed;
            skipToastRemainingRef.current = Math.max(2200, remaining);
            setIsHoveringSkipToast(true);
          }}
          onMouseLeave={() => {
            skipToastRemainingRef.current = Math.max(2200, skipToastRemainingRef.current);
            setIsHoveringSkipToast(false);
          }}
        >
          <div className={styles.skipToastHeader}>
            <span className={styles.skipToastStatus}>{skipToast.statusText}</span>
            <button
              type="button"
              className={styles.skipToastClose}
              aria-label="Close"
              onClick={(e) => {
                e.stopPropagation();
                setSkipToast(null);
                setIsHoveringSkipToast(false);
              }}
            >
              ✕
            </button>
          </div>
          {skipToast.title && <div className={styles.skipToastTitle}>{skipToast.title}</div>}
          {skipToast.summary && <div className={styles.skipToastSummary}>{skipToast.summary}</div>}
        </div>
      )}
      <FullScreenPerform />
      {/* 已弃用旧的立绘与背景舞台 */}
      {/* <OldStage /> */}
      <div id="wgStageBackdrop" className={styles.stageBackdrop} style={{ zIndex: isIOS ? -6 : undefined }}>
        <canvas id="wgStageBackdropPrev" className={styles.stageBackdropCanvas} />
        <canvas id="wgStageBackdropCur" className={styles.stageBackdropCanvas} />
      </div>
      <div id="pixiContianer" className={styles.pixiContainer} style={{ zIndex: isIOS ? '-5' : undefined }} />
      <div id="chooseContainer" className={styles.chooseContainer} />
      {GUIState.showTextBox && stageState.enableFilm === '' && !stageState.isDisableTextbox && (
        <TextBox surfaceHandlers={surfaceHandlers} />
      )}
      {GUIState.showTextBox && stageState.enableFilm !== '' && <TextBoxFilm surfaceHandlers={surfaceHandlers} />}
      <AudioContainer />
      <div
        {...surfaceHandlers}
        ref={fullScreenClickRef}
        id="FullScreenClick"
        className={styles.fullScreenClick}
      />
      <IntroContainer />
    </div>
  );
};
