import { useEffect } from 'react';
import { useDispatch } from 'react-redux';
import { setVisibility } from '@/store/GUIReducer';
import { webgalStore } from '@/store/store';
import {
  BACKLOG_SWIPE_OPEN_DIRECTION,
  BACKLOG_SWIPE_OPEN_SIGN,
  isBacklogSwipeEnabled,
  isInteractiveGestureTarget,
  isTextScrollBlockingSwipe,
  suppressNextClick,
  SWIPE_OPEN_MAX_DURATION,
  SWIPE_OPEN_MIN_DISTANCE,
  SWIPE_OPEN_VERTICAL_DOMINANCE,
  toStageSwipeDelta,
} from '@/Core/util/touchGesture';

/** 只在游玩态（无标题、菜单、回想等浮层）响应手势 */
function isGameplayGestureEnabled(): boolean {
  const gui = webgalStore.getState().GUI;
  return (
    !gui.showTitle &&
    !gui.showBacklog &&
    !gui.showMenuPanel &&
    !gui.showExtra &&
    !gui.showFlowchart &&
    !gui.showPanicOverlay &&
    !gui.showGlobalDialog
  );
}

/**
 * 竖屏布局与移动端/平板横屏模式下，竖向滑动唤出回想界面（默认下滑，与正文阅读顺序一致）。
 * - 在竖屏触控布局（body.wg-portrait）或移动端/平板横屏下生效
 * - 底栏、选项、浮层卡片等交互控件上的滑动不参与
 * - 台词正文还能沿该方向滚动时，滑动交给正文滚动
 */
export function useSwipeToOpenBacklog() {
  const dispatch = useDispatch();

  useEffect(() => {
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let startTarget: EventTarget | null = null;
    let tracking = false;
    let fired = false;

    const reset = () => {
      tracking = false;
      fired = false;
      startTarget = null;
    };

    const onTouchStart = (e: TouchEvent) => {
      reset();
      if (e.touches.length !== 1) return;
      if (!isBacklogSwipeEnabled()) return;
      if (!isGameplayGestureEnabled()) return;
      if (isInteractiveGestureTarget(e.target)) return;
      const touch = e.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = Date.now();
      startTarget = e.target;
      tracking = true;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking || fired) return;
      if (e.touches.length !== 1) {
        reset();
        return;
      }
      const touch = e.touches[0];
      const { dx, dy } = toStageSwipeDelta(touch.clientX - startX, touch.clientY - startY);

      // 横向为主的滑动属于其它手势，直接放弃
      if (Math.abs(dx) > SWIPE_OPEN_MIN_DISTANCE && Math.abs(dx) > Math.abs(dy)) {
        reset();
        return;
      }
      // 沿唤出方向的实际位移（下滑取 dy，上滑取 -dy）
      const distance = dy * BACKLOG_SWIPE_OPEN_SIGN;
      if (distance < SWIPE_OPEN_MIN_DISTANCE) return;
      if (Math.abs(dy) < Math.abs(dx) * SWIPE_OPEN_VERTICAL_DOMINANCE) return;
      if (Date.now() - startTime > SWIPE_OPEN_MAX_DURATION) {
        reset();
        return;
      }
      // 正文还没滚到头时，这一下是翻文本而不是唤出回想
      if (isTextScrollBlockingSwipe(startTarget, BACKLOG_SWIPE_OPEN_DIRECTION)) {
        reset();
        return;
      }
      if (!isGameplayGestureEnabled()) {
        reset();
        return;
      }

      fired = true;
      suppressNextClick();
      dispatch(setVisibility({ component: 'showBacklog', visibility: true }));
      dispatch(setVisibility({ component: 'showTextBox', visibility: false }));
    };

    const onTouchEnd = () => reset();

    window.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    window.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
    window.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { capture: true, passive: true });

    return () => {
      window.removeEventListener('touchstart', onTouchStart, true);
      window.removeEventListener('touchmove', onTouchMove, true);
      window.removeEventListener('touchend', onTouchEnd, true);
      window.removeEventListener('touchcancel', onTouchEnd, true);
    };
  }, [dispatch]);
}
