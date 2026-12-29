import type { StagePillarboxMode } from '@/Core/util/stageLayout';

const BACKDROP_W = 160;
const BACKDROP_H = 90;
const FALLBACK_W = 32;
const FALLBACK_H = 18;

let currentAnim: Animation | null = null;
let hasCurrentFrame = false;
let fallbackScratchCanvas: HTMLCanvasElement | null = null;
let supportsCtxFilter: boolean | null = null;

function getBackdropElements(): {
  wrap: HTMLElement | null;
  prev: HTMLCanvasElement | null;
  cur: HTMLCanvasElement | null;
} {
  return {
    wrap: document.getElementById('wgStageBackdrop'),
    prev: document.getElementById('wgStageBackdropPrev') as HTMLCanvasElement | null,
    cur: document.getElementById('wgStageBackdropCur') as HTMLCanvasElement | null,
  };
}

function ensureCanvasSize(canvas: HTMLCanvasElement) {
  if (canvas.width !== BACKDROP_W) canvas.width = BACKDROP_W;
  if (canvas.height !== BACKDROP_H) canvas.height = BACKDROP_H;
}

function getSourceDimensions(source: CanvasImageSource): { width: number; height: number } {
  const anySource = source as {
    naturalWidth?: number;
    naturalHeight?: number;
    videoWidth?: number;
    videoHeight?: number;
    width?: number;
    height?: number;
  };
  const width = Number(anySource.naturalWidth || anySource.videoWidth || anySource.width || 0);
  const height = Number(anySource.naturalHeight || anySource.videoHeight || anySource.height || 0);
  return { width, height };
}

function checkCtxFilterSupport(ctx: CanvasRenderingContext2D): boolean {
  if (supportsCtxFilter !== null) return supportsCtxFilter;
  try {
    if (!('filter' in ctx)) {
      supportsCtxFilter = false;
      return false;
    }
    ctx.filter = 'blur(4px)';
    supportsCtxFilter = ctx.filter === 'blur(4px)';
    ctx.filter = 'none';
    return supportsCtxFilter;
  } catch {
    supportsCtxFilter = false;
    return false;
  }
}

function computeCoverRect(srcW: number, srcH: number, dstX: number, dstY: number, dstW: number, dstH: number) {
  const scale = Math.max(dstW / srcW, dstH / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  return {
    dx: dstX + (dstW - drawW) / 2,
    dy: dstY + (dstH - drawH) / 2,
    dw: drawW,
    dh: drawH,
  };
}

function drawBlurredBackdrop(cur: HTMLCanvasElement, source: CanvasImageSource, srcW: number, srcH: number): boolean {
  ensureCanvasSize(cur);
  const ctx = cur.getContext('2d');
  if (!ctx) return false;

  ctx.save();
  ctx.clearRect(0, 0, BACKDROP_W, BACKDROP_H);

  if (checkCtxFilterSupport(ctx)) {
    const rect = computeCoverRect(srcW, srcH, -16, -9, BACKDROP_W + 32, BACKDROP_H + 18);
    ctx.filter = 'blur(8px) brightness(0.42)';
    ctx.drawImage(source, rect.dx, rect.dy, rect.dw, rect.dh);
    ctx.filter = 'none';
  } else {
    if (!fallbackScratchCanvas) {
      fallbackScratchCanvas = document.createElement('canvas');
      fallbackScratchCanvas.width = FALLBACK_W;
      fallbackScratchCanvas.height = FALLBACK_H;
    }
    const fCtx = fallbackScratchCanvas.getContext('2d');
    if (fCtx) {
      fCtx.clearRect(0, 0, FALLBACK_W, FALLBACK_H);
      fCtx.imageSmoothingEnabled = true;
      const smallRect = computeCoverRect(srcW, srcH, 0, 0, FALLBACK_W, FALLBACK_H);
      fCtx.drawImage(source, smallRect.dx, smallRect.dy, smallRect.dw, smallRect.dh);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(fallbackScratchCanvas, -8, -5, BACKDROP_W + 16, BACKDROP_H + 10);
    } else {
      const rect = computeCoverRect(srcW, srcH, 0, 0, BACKDROP_W, BACKDROP_H);
      ctx.drawImage(source, rect.dx, rect.dy, rect.dw, rect.dh);
    }
    ctx.fillStyle = 'rgba(0, 0, 0, 0.56)';
    ctx.fillRect(0, 0, BACKDROP_W, BACKDROP_H);
  }

  ctx.restore();
  return true;
}

function cancelActiveAnimation() {
  if (currentAnim) {
    currentAnim.cancel();
    currentAnim = null;
  }
}

export function setStageBackdropMode(mode: StagePillarboxMode): void {
  const { wrap, prev, cur } = getBackdropElements();
  if (wrap) {
    wrap.dataset.mode = mode;
  }
  if (mode !== 'blur') {
    cancelActiveAnimation();
    hasCurrentFrame = false;
    if (cur) {
      cur.style.opacity = '0';
      cur.getContext('2d')?.clearRect(0, 0, cur.width, cur.height);
    }
    if (prev) {
      prev.style.opacity = '0';
      prev.getContext('2d')?.clearRect(0, 0, prev.width, prev.height);
    }
  }
}

export function clearStageBackdrop(durationMs = 0): void {
  const { prev, cur } = getBackdropElements();
  cancelActiveAnimation();
  hasCurrentFrame = false;
  if (prev) {
    prev.style.opacity = '0';
    prev.getContext('2d')?.clearRect(0, 0, prev.width, prev.height);
  }
  if (!cur) return;
  if (durationMs > 0 && typeof cur.animate === 'function') {
    const startOpacity = parseFloat(getComputedStyle(cur).opacity || '1') || 0;
    if (startOpacity <= 0) {
      cur.style.opacity = '0';
      cur.getContext('2d')?.clearRect(0, 0, cur.width, cur.height);
      return;
    }
    const anim = cur.animate([{ opacity: startOpacity }, { opacity: 0 }], {
      duration: durationMs,
      easing: 'ease-out',
      fill: 'forwards',
    });
    currentAnim = anim;
    anim.onfinish = () => {
      if (currentAnim !== anim) return;
      currentAnim = null;
      cur.style.opacity = '0';
      cur.getContext('2d')?.clearRect(0, 0, cur.width, cur.height);
      anim.cancel();
    };
  } else {
    cur.style.opacity = '0';
    cur.getContext('2d')?.clearRect(0, 0, cur.width, cur.height);
  }
}

export function updateStageBackdropFromSource(
  source: CanvasImageSource | null,
  options: { mode: StagePillarboxMode; durationMs?: number },
): void {
  const { wrap, prev, cur } = getBackdropElements();
  if (wrap) {
    wrap.dataset.mode = options.mode;
  }
  const durationMs = Math.max(0, options.durationMs ?? 0);

  if (!source || options.mode !== 'blur') {
    clearStageBackdrop(durationMs);
    return;
  }

  const { width: srcW, height: srcH } = getSourceDimensions(source);
  if (srcW <= 0 || srcH <= 0 || !cur) {
    return;
  }

  cancelActiveAnimation();

  if (prev && hasCurrentFrame && cur.width > 0 && cur.height > 0) {
    ensureCanvasSize(prev);
    const pCtx = prev.getContext('2d');
    if (pCtx) {
      pCtx.clearRect(0, 0, BACKDROP_W, BACKDROP_H);
      pCtx.drawImage(cur, 0, 0);
      prev.style.opacity = '1';
    }
  } else if (prev) {
    prev.style.opacity = '0';
  }

  let drawn = false;
  try {
    drawn = drawBlurredBackdrop(cur, source, srcW, srcH);
  } catch {
    // Tainted canvas or non-drawable frame fallback
    drawn = false;
  }

  if (!drawn) {
    clearStageBackdrop(0);
    return;
  }

  hasCurrentFrame = true;

  if (durationMs > 0 && typeof cur.animate === 'function') {
    cur.style.opacity = '0';
    const anim = cur.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: durationMs,
      easing: 'ease-in-out',
      fill: 'forwards',
    });
    currentAnim = anim;
    anim.onfinish = () => {
      if (currentAnim !== anim) return;
      currentAnim = null;
      cur.style.opacity = '1';
      if (prev) prev.style.opacity = '0';
      anim.cancel();
    };
  } else {
    cur.style.opacity = '1';
    if (prev) prev.style.opacity = '0';
  }
}
