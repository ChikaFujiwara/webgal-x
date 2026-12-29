import { afterEach, describe, expect, it } from 'vitest';
import {
  isBacklogSwipeEnabled,
  isInteractiveGestureTarget,
  isStageRotated90Deg,
  toStageSwipeDelta,
} from '@/Core/util/touchGesture';

const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const originalDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');

function restoreGlobal(name: 'window' | 'navigator' | 'document', descriptor?: PropertyDescriptor) {
  if (descriptor) {
    Object.defineProperty(globalThis, name, descriptor);
  } else {
    delete (globalThis as Record<string, unknown>)[name];
  }
}

function setGlobals(opts: {
  isMobile?: boolean;
  coarsePointer?: boolean;
  maxTouchPoints?: number;
  userAgent?: string;
  platform?: string;
  userAgentData?: { platform?: string; mobile?: boolean };
  hasPortraitClass?: boolean;
  rootTransform?: string;
  hasOntouchstart?: boolean;
}) {
  const win: Record<string, unknown> = {
    __WEBGAL_DEVICE_INFO__: {
      isIOS: false,
      isIOSPhone: false,
      isIPad: false,
      isMobile: opts.isMobile ?? false,
    },
    matchMedia: (query: string) => ({
      matches: query === '(pointer: coarse)' ? Boolean(opts.coarsePointer) : false,
    }),
  };
  if (opts.hasOntouchstart) {
    win.ontouchstart = null;
  }

  Object.defineProperty(globalThis, 'window', {
    value: win,
    configurable: true,
    writable: true,
  });

  Object.defineProperty(globalThis, 'navigator', {
    value: {
      maxTouchPoints: opts.maxTouchPoints ?? 0,
      userAgent: opts.userAgent ?? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      platform: opts.platform ?? 'Win32',
      userAgentData: opts.userAgentData,
    },
    configurable: true,
    writable: true,
  });

  Object.defineProperty(globalThis, 'document', {
    value: {
      body: {
        classList: {
          contains: (cls: string) => cls === 'wg-portrait' && Boolean(opts.hasPortraitClass),
        },
      },
      getElementById: (id: string) =>
        id === 'root' ? { style: { transform: opts.rootTransform ?? '' } } : null,
    },
    configurable: true,
    writable: true,
  });
}

afterEach(() => {
  restoreGlobal('window', originalWindowDescriptor);
  restoreGlobal('navigator', originalNavigatorDescriptor);
  restoreGlobal('document', originalDocumentDescriptor);
});

describe('touchGesture', () => {
  describe('isBacklogSwipeEnabled', () => {
    it('returns true on mobile landscape via __WEBGAL_DEVICE_INFO__.isMobile', () => {
      setGlobals({ isMobile: true, maxTouchPoints: 5, hasPortraitClass: false });
      expect(isBacklogSwipeEnabled()).toBe(true);
    });

    it('returns true on mobile landscape via coarse pointer (desktop site mode)', () => {
      setGlobals({ isMobile: false, coarsePointer: true, maxTouchPoints: 5, hasPortraitClass: false });
      expect(isBacklogSwipeEnabled()).toBe(true);
    });

    it('returns true on portrait touch layout even if not flagged as mobile', () => {
      setGlobals({ isMobile: false, coarsePointer: false, maxTouchPoints: 5, hasPortraitClass: true });
      expect(isBacklogSwipeEnabled()).toBe(true);
    });

    it('returns false on desktop mouse', () => {
      setGlobals({ isMobile: false, coarsePointer: false, maxTouchPoints: 0, hasPortraitClass: false });
      expect(isBacklogSwipeEnabled()).toBe(false);
    });

    it('returns false on desktop touchscreen laptop in landscape', () => {
      setGlobals({ isMobile: false, coarsePointer: false, maxTouchPoints: 10, hasPortraitClass: false });
      expect(isBacklogSwipeEnabled()).toBe(false);
    });
  });

  describe('stage rotation mapping', () => {
    it('detects rotate(90deg) on #root', () => {
      setGlobals({ rootTransform: 'rotate(90deg) translate(10px, 20px) scale(0.5, 0.5)' });
      expect(isStageRotated90Deg()).toBe(true);

      setGlobals({ rootTransform: 'translate(0px, 0px) scale(0.5, 0.5)' });
      expect(isStageRotated90Deg()).toBe(false);
    });

    it('preserves delta when unrotated and maps screen-left to stage-down when rotated 90deg', () => {
      expect(toStageSwipeDelta(12, 70, false)).toEqual({ dx: 12, dy: 70 });
      expect(toStageSwipeDelta(-70, 10, true)).toEqual({ dx: 10, dy: 70 });
    });
  });

  describe('isInteractiveGestureTarget', () => {
    const makeTarget = (matchedSelectors: string[]) =>
      ({
        closest: (selector: string) =>
          matchedSelectors.some((item) => selector.includes(item)) ? ({} as Element) : null,
      }) as unknown as EventTarget;

    it('returns true for elements matching [data-wg-gesture-ignore="true"] or #wgBottomControlPanel', () => {
      expect(isInteractiveGestureTarget(makeTarget(['[data-wg-gesture-ignore="true"]']))).toBe(true);
      expect(isInteractiveGestureTarget(makeTarget(['#wgBottomControlPanel']))).toBe(true);
    });

    it('returns false for normal stage targets', () => {
      expect(isInteractiveGestureTarget(makeTarget([]))).toBe(false);
    });
  });
});
