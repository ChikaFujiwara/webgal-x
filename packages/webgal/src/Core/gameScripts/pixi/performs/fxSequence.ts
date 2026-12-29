import * as PIXI from 'pixi.js';
import { registerPrefixPerform } from '@/Core/util/pixiPerformManager/pixiPerformManager';
import { WebGAL } from '@/Core/WebGAL';
import { logger } from '@/Core/util/logger';

interface IFxFrameSpec {
  src: string;
  ms: number;
}

interface IFxManifest {
  name?: string;
  loop?: boolean;
  width?: number;
  height?: number;
  frames: IFxFrameSpec[];
}

function createFxSequencePerform(fullName: string) {
  const fxName = fullName.slice('fx:'.length).trim();
  const pixiStage = WebGAL.gameplay.pixiStage;
  if (!pixiStage || !fxName) {
    return {};
  }

  const tickerKey = `fx-seq-${fxName}-${Math.random().toString(36).slice(2, 8)}`;
  const container = new PIXI.Container();
  const sprite = new PIXI.Sprite(PIXI.Texture.EMPTY);
  sprite.width = pixiStage.stageWidth;
  sprite.height = pixiStage.stageHeight;
  sprite.visible = false;
  container.addChild(sprite);
  pixiStage.foregroundEffectsContainer.addChild(container);

  let disposed = false;
  let manifest: IFxManifest | null = null;
  const loadedTextures = new Map<string, PIXI.Texture>();
  let frameIndex = 0;
  let elapsedMs = 0;
  let finished = false;
  let registered = false;

  const destroyLoadedTextures = () => {
    for (const tex of loadedTextures.values()) {
      try {
        tex.destroy(true);
      } catch {
        // ignore texture cleanup errors
      }
    }
    loadedTextures.clear();
  };

  const applyFrame = (idx: number) => {
    if (!manifest || !manifest.frames.length) return;
    const spec = manifest.frames[idx];
    const tex = spec ? loadedTextures.get(spec.src) : undefined;
    if (tex && tex.valid) {
      sprite.texture = tex;
      sprite.width = pixiStage.stageWidth;
      sprite.height = pixiStage.stageHeight;
      sprite.visible = true;
    }
  };

  const tickerFn = () => {
    if (disposed || finished || !manifest || !manifest.frames.length) return;
    const deltaMs = pixiStage.currentApp?.ticker.deltaMS ?? 16.67;
    elapsedMs += Math.max(0, deltaMs);

    let stepLimit = manifest.frames.length;
    while (stepLimit-- > 0) {
      const currentSpec = manifest.frames[frameIndex];
      const frameMs = Math.max(16, currentSpec?.ms || 33);
      if (elapsedMs < frameMs) break;
      elapsedMs -= frameMs;
      if (frameIndex + 1 < manifest.frames.length) {
        frameIndex += 1;
      } else if (manifest.loop) {
        frameIndex = 0;
      } else {
        finished = true;
        sprite.visible = false;
        pixiStage.requestRender();
        return;
      }
    }
    applyFrame(frameIndex);
  };

  void (async () => {
    try {
      const basePath = `./game/fx/${encodeURIComponent(fxName)}`;
      const resp = await fetch(`${basePath}/manifest.json`);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as IFxManifest;
      if (disposed || !data?.frames?.length) return;
      manifest = data;

      const uniqueSrcs = Array.from(new Set(data.frames.map((f) => f.src).filter(Boolean)));
      await Promise.all(
        uniqueSrcs.map(async (src) => {
          const url = `${basePath}/${src}`;
          const tex = PIXI.Texture.from(url);
          if (!tex.baseTexture.valid) {
            await new Promise<void>((resolve) => {
              const onReady = () => {
                cleanupListeners();
                resolve();
              };
              const onErr = () => {
                cleanupListeners();
                resolve();
              };
              const cleanupListeners = () => {
                tex.baseTexture.off('loaded', onReady);
                tex.baseTexture.off('error', onErr);
              };
              tex.baseTexture.on('loaded', onReady);
              tex.baseTexture.on('error', onErr);
            });
          }
          if (disposed) {
            tex.destroy(true);
          } else {
            loadedTextures.set(src, tex);
          }
        }),
      );

      if (disposed) {
        destroyLoadedTextures();
        return;
      }

      frameIndex = 0;
      elapsedMs = 0;
      applyFrame(0);
      pixiStage.registerAnimation(
        {
          setStartState: () => {},
          setEndState: () => {},
          tickerFunc: tickerFn,
        },
        tickerKey,
      );
      registered = true;
      pixiStage.requestRender();
    } catch (err) {
      logger.warn(`FX 序列帧加载失败: ${fxName}`, err);
    }
  })();

  return {
    cleanup: () => {
      disposed = true;
      if (registered) {
        pixiStage.removeAnimation(tickerKey);
        registered = false;
      }
      if (container.parent) {
        container.parent.removeChild(container);
      }
      container.destroy({ children: true });
      destroyLoadedTextures();
      pixiStage.requestRender();
    },
  };
}

registerPrefixPerform('fx:', createFxSequencePerform);
