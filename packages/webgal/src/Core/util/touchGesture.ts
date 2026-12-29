/**
 * 触摸手势公共判定与点击屏蔽。
 * 目前服务于竖屏布局与移动端横屏下的两个手势：
 * 1. 游玩时竖向滑动唤出回想（Backlog）
 * 2. 回想界面内左右滑动关闭
 */

/**
 * 唤出回想的滑动方向。
 * 'down'：手指向下滑。与正文从上到下的阅读顺序一致，回想里也是越新的记录越靠下，
 * 所以“把上面的旧文本拉下来”更符合直觉。
 * 想改回上滑，只需把这里改成 'up'。
 */
export const BACKLOG_SWIPE_OPEN_DIRECTION: 'down' | 'up' = 'down';
/** 唤出回想的滑动方向对应的纵向符号（向下滑 dy 为正，向上滑为负） */
export const BACKLOG_SWIPE_OPEN_SIGN = BACKLOG_SWIPE_OPEN_DIRECTION === 'down' ? 1 : -1;

/** 唤出回想的纵向最小位移（CSS px） */
export const SWIPE_OPEN_MIN_DISTANCE = 56;
/** 唤出回想手势的最长持续时间（ms），超过视为缓慢拖动而不是一次滑动 */
export const SWIPE_OPEN_MAX_DURATION = 800;
/** 纵向位移需要大于横向位移的倍数，避免斜向滑动误触 */
export const SWIPE_OPEN_VERTICAL_DOMINANCE = 1.2;
/** 左右滑动关闭回想的最小横向位移（CSS px） */
export const SWIPE_CLOSE_MIN_DISTANCE = 64;
/** 关闭手势中横向需领先于纵向的倍数 */
export const SWIPE_CLOSE_HORIZONTAL_DOMINANCE = 1.15;
/** 手势结束后屏蔽合成 click 的时长（ms） */
const CLICK_SUPPRESS_MS = 600;

let clickSuppressedUntil = 0;

/**
 * 屏蔽紧跟在手势之后的那一次 click。
 * 手机上触摸滑动结束后，浏览器可能仍补发一次 click，
 * 在竖屏里会造成“滑动顺带推进一句剧情”或重新唤出台词框。
 */
export function suppressNextClick(ms = CLICK_SUPPRESS_MS) {
  clickSuppressedUntil = Date.now() + ms;
}

export function isNextClickSuppressed(): boolean {
  return Date.now() < clickSuppressedUntil;
}

/** 是否为触摸设备（含带触摸屏的桌面环境） */
export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return navigator.maxTouchPoints > 0 || 'ontouchstart' in window;
}

/** 是否为移动端/平板设备（用于横屏下启用触控滑动手势，避免影响带触摸屏的桌面笔记本） */
export function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.__WEBGAL_DEVICE_INFO__?.isMobile) return true;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) {
    return true;
  }
  if (typeof navigator === 'undefined') return false;
  const navWithUAData = navigator as Navigator & {
    userAgentData?: { platform?: string; mobile?: boolean };
  };
  const userAgent = navigator.userAgent || '';
  const platform = navWithUAData.userAgentData?.platform || navigator.platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;
  return (
    /iPhone|iPod|iPad|Android|Mobile|Tablet|HarmonyOS|OpenHarmony|Windows Phone|BlackBerry|webOS|Silk/i.test(
      userAgent,
    ) ||
    (/Mac/i.test(platform) && maxTouchPoints > 1) ||
    Boolean(navWithUAData.userAgentData?.mobile)
  );
}

/** 当前是否处于竖屏上下分栏布局（由 index.html 计算后写到 body 上） */
export function isPortraitLayout(): boolean {
  if (typeof document === 'undefined') return false;
  return document.body.classList.contains('wg-portrait');
}

/** 当前是否启用滑动唤出回想手势（竖屏触控布局或移动端/平板横屏） */
export function isBacklogSwipeEnabled(): boolean {
  return isTouchDevice() && (isPortraitLayout() || isMobileDevice());
}

/**
 * 舞台根节点是否被强制顺时针旋转 90°（如关闭竖屏分栏时非 iOS 竖屏强制横屏）。
 */
export function isStageRotated90Deg(): boolean {
  if (typeof document === 'undefined') return false;
  const transform = document.getElementById('root')?.style.transform || '';
  return /rotate\(\s*90deg\s*\)/i.test(transform);
}

/**
 * 将屏幕坐标下的触摸位移映射到舞台视觉坐标系。
 * 当 #root 顺时针旋转 90° 时，视觉上的向下对应屏幕向左（-dx），向右对应屏幕向下（+dy）。
 */
export function toStageSwipeDelta(dx: number, dy: number, rotated90 = isStageRotated90Deg()): { dx: number; dy: number } {
  if (rotated90) {
    return { dx: dy, dy: -dx };
  }
  return { dx, dy };
}

/** 手势起点是否落在按钮 / 选项 / 译注等交互控件上 */
export function isInteractiveGestureTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== 'function') return false;
  return Boolean(
    el.closest(
      '#wgBottomControlPanel, #wgBottomControlPanelFilm, #chooseContainer, #wgTopHud, ' +
        '[data-wg-gesture-ignore="true"], input, textarea, select, button, [role="button"]',
    ),
  );
}

/**
 * 手势起点所在的台词正文是否还能沿该手势方向滚动。
 * 还能滚时竖向滑动优先交给正文滚动，不触发回想手势。
 */
export function isTextScrollBlockingSwipe(target: EventTarget | null, direction: 'down' | 'up'): boolean {
  const el = target as HTMLElement | null;
  const scrollEl = el?.closest?.('[data-wg-text-scroll="true"]') as HTMLElement | null;
  if (!scrollEl) return false;
  const canScrollUp = scrollEl.scrollTop > 2;
  const canScrollDown = scrollEl.scrollTop + scrollEl.clientHeight < scrollEl.scrollHeight - 2;
  return direction === 'down' ? canScrollUp : canScrollDown;
}
