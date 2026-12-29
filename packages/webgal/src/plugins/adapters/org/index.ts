import type { WebGALPlugin } from '@webgal/compiler/plugin';

export interface HotspotItem {
  slot: number;
  buttonIndex: number;
  name: string;
  img1: string;
  img2: string;
  x: number;
  y: number;
  label: string;
}

export interface IOrgBridgeOptions {
  /** Logical stage width in pixels (default: 960). */
  stageWidth?: number;
  /** Logical stage height in pixels (default: 540). */
  stageHeight?: number;
  /** Default badge prompt shown during hotspot investigation. */
  defaultPrompt?: string;
  /** Prefix shown when hovering a hotspot item. */
  hoverPromptPrefix?: string;
}

const DEFAULT_STAGE_W = 960;
const DEFAULT_STAGE_H = 540;
const DEFAULT_PROMPT = '请点击画面中的位置进行调查';
const DEFAULT_HOVER_PREFIX = '点击调查：';
const OVERLAY_ID = 'org-hotspot-overlay';

let shakeRafId: number | null = null;
let activeOverlayCleanup: (() => void) | null = null;

function findStageElement(): HTMLElement | null {
  return document.getElementById('pixiContianer') ?? document.getElementById('pixiContainer');
}

function findStageCanvas(): HTMLCanvasElement | null {
  const host = findStageElement();
  if (!host) return null;
  return host.querySelector('canvas');
}

function runScreenShake(
  ampX: number,
  ampY: number,
  durationMs: number,
  stageW = DEFAULT_STAGE_W,
  stageH = DEFAULT_STAGE_H,
): void {
  const host = findStageElement();
  if (!host || durationMs <= 0) return;

  if (shakeRafId !== null) {
    cancelAnimationFrame(shakeRafId);
    shakeRafId = null;
  }

  const prevTransform = host.style.transform;
  const start = performance.now();

  const step = (now: number) => {
    const elapsed = now - start;
    if (elapsed >= durationMs) {
      host.style.transform = prevTransform;
      shakeRafId = null;
      return;
    }
    const progress = elapsed / durationMs;
    const decay = 1 - progress * 0.35;
    const rect = host.getBoundingClientRect();
    const scaleX = rect.width > 0 ? rect.width / stageW : 1;
    const scaleY = rect.height > 0 ? rect.height / stageH : 1;
    const dx = (Math.random() * 2 - 1) * ampX * scaleX * decay;
    const dy = (Math.random() * 2 - 1) * ampY * scaleY * decay;
    host.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
    shakeRafId = requestAnimationFrame(step);
  };

  shakeRafId = requestAnimationFrame(step);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load hotspot image: ${src}`));
    img.src = src;
  });
}

function cleanupHotspotOverlay(): void {
  if (activeOverlayCleanup) {
    activeOverlayCleanup();
    activeOverlayCleanup = null;
  }
  if (typeof document === 'undefined') return;
  const stale = document.getElementById(OVERLAY_ID);
  stale?.remove();
}

function showHotspotOverlay(
  items: HotspotItem[],
  onSelect: (item: HotspotItem) => void,
  stageW = DEFAULT_STAGE_W,
  stageH = DEFAULT_STAGE_H,
  defaultPrompt = DEFAULT_PROMPT,
  hoverPromptPrefix = DEFAULT_HOVER_PREFIX,
): void {
  cleanupHotspotOverlay();

  const container = document.createElement('div');
  container.id = OVERLAY_ID;
  container.style.position = 'fixed';
  container.style.zIndex = '999';
  container.style.pointerEvents = 'auto';
  container.style.userSelect = 'none';
  container.style.overflow = 'hidden';
  container.style.cursor = 'default';

  const canvas = document.createElement('canvas');
  canvas.width = stageW;
  canvas.height = stageH;
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  container.appendChild(canvas);

  const badge = document.createElement('div');
  badge.style.position = 'absolute';
  badge.style.top = '12px';
  badge.style.left = '12px';
  badge.style.padding = '6px 12px';
  badge.style.borderRadius = '6px';
  badge.style.background = 'rgba(0, 0, 0, 0.65)';
  badge.style.color = '#fff';
  badge.style.fontSize = '14px';
  badge.style.letterSpacing = '0.04em';
  badge.style.pointerEvents = 'none';
  badge.style.transition = 'opacity 120ms ease';
  badge.textContent = defaultPrompt;
  container.appendChild(badge);

  document.body.appendChild(container);

  const syncBounds = () => {
    const refEl = findStageCanvas() ?? findStageElement();
    if (refEl) {
      const r = refEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        container.style.left = `${r.left}px`;
        container.style.top = `${r.top}px`;
        container.style.width = `${r.width}px`;
        container.style.height = `${r.height}px`;
        return;
      }
    }
    container.style.left = '0';
    container.style.top = '0';
    container.style.width = '100vw';
    container.style.height = '100vh';
  };
  syncBounds();

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncBounds) : null;
  const stageEl = findStageCanvas() ?? findStageElement();
  if (ro && stageEl) ro.observe(stageEl);
  window.addEventListener('resize', syncBounds);

  const ctx2d = canvas.getContext('2d');
  if (!ctx2d) {
    cleanupHotspotOverlay();
    if (items[0]) onSelect(items[0]);
    return;
  }

  let disposed = false;
  let hoveredIdx = -1;

  interface LoadedLayer {
    item: HotspotItem;
    img1: HTMLImageElement;
    img2: HTMLImageElement;
    alphaData: Uint8ClampedArray;
    w: number;
    h: number;
  }
  const layers: LoadedLayer[] = [];

  const redraw = () => {
    if (disposed) return;
    ctx2d.clearRect(0, 0, stageW, stageH);
    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      const img = i === hoveredIdx ? layer.img2 : layer.img1;
      ctx2d.drawImage(img, layer.item.x, layer.item.y);
    }
  };

  const hitTest = (clientX: number, clientY: number): number => {
    const r = canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return -1;
    const sx = Math.floor(((clientX - r.left) / r.width) * stageW);
    const sy = Math.floor(((clientY - r.top) / r.height) * stageH);
    if (sx < 0 || sy < 0 || sx >= stageW || sy >= stageH) return -1;

    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i];
      const lx = sx - layer.item.x;
      const ly = sy - layer.item.y;
      if (lx < 0 || ly < 0 || lx >= layer.w || ly >= layer.h) continue;
      const alpha = layer.alphaData[(ly * layer.w + lx) * 4 + 3];
      if (alpha > 10) {
        return i;
      }
    }
    return -1;
  };

  const handlePointerMove = (e: PointerEvent) => {
    if (disposed || layers.length === 0) return;
    const hit = hitTest(e.clientX, e.clientY);
    if (hit !== hoveredIdx) {
      hoveredIdx = hit;
      container.style.cursor = hit >= 0 ? 'pointer' : 'default';
      if (hit >= 0) {
        const name = layers[hit].item.name || '调查';
        badge.textContent = `${hoverPromptPrefix}${name}`;
      } else {
        badge.textContent = defaultPrompt;
      }
      redraw();
    }
  };

  const handleClick = (e: MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (disposed || layers.length === 0) return;
    const hit = hitTest(e.clientX, e.clientY);
    if (hit >= 0) {
      const chosen = layers[hit].item;
      cleanupHotspotOverlay();
      onSelect(chosen);
    }
  };

  const stopBubble = (e: Event) => {
    e.stopPropagation();
  };

  container.addEventListener('pointermove', handlePointerMove);
  container.addEventListener('pointerdown', stopBubble);
  container.addEventListener('pointerup', stopBubble);
  container.addEventListener('click', handleClick);

  activeOverlayCleanup = () => {
    disposed = true;
    ro?.disconnect();
    window.removeEventListener('resize', syncBounds);
    container.removeEventListener('pointermove', handlePointerMove);
    container.removeEventListener('pointerdown', stopBubble);
    container.removeEventListener('pointerup', stopBubble);
    container.removeEventListener('click', handleClick);
    container.remove();
  };

  // Preload all layers and extract alpha masks for pixel-perfect hit testing
  Promise.all(
    items.map(async (item) => {
      const img1 = await loadImage(item.img1);
      const img2 = item.img2 && item.img2 !== item.img1 ? await loadImage(item.img2) : img1;
      const off = document.createElement('canvas');
      const w = img1.naturalWidth || stageW;
      const h = img1.naturalHeight || stageH;
      off.width = w;
      off.height = h;
      const octx = off.getContext('2d');
      const alphaData = octx
        ? (() => {
            octx.drawImage(img1, 0, 0);
            return octx.getImageData(0, 0, w, h).data;
          })()
        : new Uint8ClampedArray(w * h * 4);
      return { item, img1, img2, alphaData, w, h };
    }),
  )
    .then((loaded) => {
      if (disposed) return;
      layers.push(...loaded);
      redraw();
    })
    .catch((err) => {
      console.error('[org-bridge] hotspotChoice load failed:', err);
      if (!disposed) {
        cleanupHotspotOverlay();
        if (items[0]) onSelect(items[0]);
      }
    });
}

export const orgBridgePlugin = (options?: IOrgBridgeOptions): WebGALPlugin => {
  const stageW = options?.stageWidth ?? DEFAULT_STAGE_W;
  const stageH = options?.stageHeight ?? DEFAULT_STAGE_H;
  const defaultPrompt = options?.defaultPrompt ?? DEFAULT_PROMPT;
  const hoverPromptPrefix = options?.hoverPromptPrefix ?? DEFAULT_HOVER_PREFIX;

  return {
    name: 'org-bridge',
    version: '0.1.0',
    commands: {
      screenShake: {
        autoNext: true,
        execute(args) {
          const ampX = Number(args.x ?? 5);
          const ampY = Number(args.y ?? 5);
          const duration = Number(args.duration ?? 300);
          runScreenShake(ampX, ampY, duration, stageW, stageH);
        },
      },
      hotspotChoice: {
        blockingInput: true,
        execute(args, ctx) {
          let items: HotspotItem[] = [];
          try {
            const parsed = JSON.parse(String(args.spec ?? '[]'));
            if (Array.isArray(parsed)) {
              items = parsed as HotspotItem[];
            }
          } catch (err) {
            console.error('[org-bridge] Invalid hotspotChoice spec:', err);
          }
          if (items.length === 0) {
            ctx.resume();
            return;
          }
          showHotspotOverlay(
            items,
            (chosen) => {
              ctx.resume({ jumpLabel: chosen.label });
            },
            stageW,
            stageH,
            defaultPrompt,
            hoverPromptPrefix,
          );
        },
      },
    },
    dispose() {
      if (shakeRafId !== null) {
        cancelAnimationFrame(shakeRafId);
        shakeRafId = null;
      }
      cleanupHotspotOverlay();
    },
  };
};

export { orgBridgeManifest } from './manifest';
