import * as PIXI from 'pixi.js';
import { registerPrefixPerform } from '@/Core/util/pixiPerformManager/pixiPerformManager';
import { WebGAL } from '@/Core/WebGAL';

function createScreenFlashPerform(fullName: string) {
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage) {
    return {};
  }

  const parts = fullName.slice('flash:'.length).split(':');
  const rawHex = (parts[0] || 'ffffff').replace(/[^0-9a-fA-F]/g, '');
  const hex = rawHex.length === 6 ? rawHex : 'ffffff';
  const colorInt = Number.parseInt(hex, 16);
  const safeColor = Number.isFinite(colorInt) ? colorInt : 0xffffff;
  const parsedMs = Number(parts[1]);
  const durationMs = Number.isFinite(parsedMs) && parsedMs > 0 ? Math.max(120, Math.min(1200, parsedMs)) : 300;

  const r = (safeColor >> 16) & 0xff;
  const g = (safeColor >> 8) & 0xff;
  const b = safeColor & 0xff;
  const luma = (r * 299 + g * 587 + b * 114) / 255000;
  const peakAlpha = luma >= 0.45 ? 0.85 : 0.6;

  const tickerKey = `screen-flash-${Math.random().toString(36).slice(2, 8)}`;
  const gfx = new PIXI.Graphics();
  gfx.beginFill(safeColor, 1);
  gfx.drawRect(0, 0, pixiStage.stageWidth, pixiStage.stageHeight);
  gfx.endFill();
  gfx.alpha = peakAlpha;
  pixiStage.foregroundEffectsContainer.addChild(gfx);

  let elapsedMs = 0;
  let cleaned = false;

  const tickerFn = () => {
    if (cleaned) return;
    const deltaMs = pixiStage.currentApp?.ticker.deltaMS ?? 16.67;
    elapsedMs += Math.max(0, deltaMs);
    const t = Math.min(1, elapsedMs / durationMs);
    const rem = 1 - t;
    gfx.alpha = peakAlpha * rem * rem;
    pixiStage.requestRender();
  };

  pixiStage.registerAnimation(
    {
      setStartState: () => {},
      setEndState: () => {},
      tickerFunc: tickerFn,
    },
    tickerKey,
  );
  pixiStage.requestRender();

  return {
    cleanup: () => {
      if (cleaned) return;
      cleaned = true;
      pixiStage.removeAnimation(tickerKey);
      if (gfx.parent) {
        gfx.parent.removeChild(gfx);
      }
      gfx.destroy();
      pixiStage.requestRender();
    },
  };
}

registerPrefixPerform('flash:', createScreenFlashPerform);
