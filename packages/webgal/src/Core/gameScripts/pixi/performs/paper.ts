import * as PIXI from 'pixi.js';
import { registerPerform } from '@/Core/util/pixiPerformManager/pixiPerformManager';
import { WebGAL } from '@/Core/WebGAL';
import { SCREEN_CONSTANTS } from '@/Core/util/constants';

type ContainerType = 'foreground' | 'background';

interface PaperParticleSprite extends PIXI.Sprite {
  vy: number;
  baseX: number;
  swayAmp: number;
  swaySpeed: number;
  swayPhase: number;
  rotSpeed: number;
  flipSpeed: number;
  flipPhase: number;
  baseScale: number;
}

const CELL_SIZE = 32;
const PAPER_COLORS = ['#ff6b9d', '#ffd166', '#5bc0eb', '#7be495', '#ff8c61', '#ffffff'];

function createPaperAtlasCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = CELL_SIZE * PAPER_COLORS.length;
  canvas.height = CELL_SIZE;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    PAPER_COLORS.forEach((color, index) => {
      const ox = index * CELL_SIZE + (CELL_SIZE - 24) / 2;
      const oy = (CELL_SIZE - 14) / 2;
      ctx.fillStyle = color;
      ctx.fillRect(ox, oy, 24, 14);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.fillRect(ox, oy, 24, 4);
    });
  }
  return canvas;
}

const pixiPaper = (tickerKey: string, containerType: ContainerType, maxNumber: number, scale: number) => {
  const pixiStage = WebGAL.gameplay.pixiStage!;
  const effectsContainer =
    containerType === 'foreground' ? pixiStage.foregroundEffectsContainer : pixiStage.backgroundEffectsContainer;

  const stageWidth = pixiStage.stageWidth;
  const stageHeight = pixiStage.stageHeight;
  const resRatio = stageHeight / SCREEN_CONSTANTS.height;

  const container = new PIXI.Container();
  container.width = stageWidth;
  container.height = stageHeight;
  effectsContainer.addChild(container);

  const particleContainer = new PIXI.ParticleContainer(maxNumber, {
    scale: true,
    position: true,
    rotation: true,
    alpha: true,
    uvs: false,
  });
  container.addChild(particleContainer);

  // 每次创建独立 BaseTexture，避免 pixiInit 调用 destroy({ baseTexture: true }) 后污染下次复用
  const atlasCanvas = createPaperAtlasCanvas();
  const baseTexture = PIXI.BaseTexture.from(atlasCanvas);
  const textures = PAPER_COLORS.map(
    (_, idx) => new PIXI.Texture(baseTexture, new PIXI.Rectangle(idx * CELL_SIZE, 0, CELL_SIZE, CELL_SIZE)),
  );

  const particles: PaperParticleSprite[] = [];

  const resetParticle = (p: PaperParticleSprite, isInitialSpawn = false) => {
    p.baseScale = scale * resRatio * (0.65 + Math.random() * 0.55);
    p.scale.set(p.baseScale);
    p.anchor.set(0.5);

    p.baseX = Math.random() * stageWidth;
    p.x = p.baseX;
    p.y = isInitialSpawn ? Math.random() * stageHeight : -(Math.random() * 60 * resRatio + p.height);

    p.vy = (2.0 + Math.random() * 2.4) * resRatio;
    p.swayAmp = (18 + Math.random() * 36) * resRatio;
    p.swaySpeed = 0.025 + Math.random() * 0.03;
    p.swayPhase = Math.random() * Math.PI * 2;
    p.rotation = Math.random() * Math.PI * 2;
    p.rotSpeed = (Math.random() - 0.5) * 0.07;
    p.flipSpeed = 0.06 + Math.random() * 0.07;
    p.flipPhase = Math.random() * Math.PI * 2;
    p.alpha = 0.8 + Math.random() * 0.2;
  };

  for (let i = 0; i < maxNumber; i++) {
    const tex = textures[i % textures.length];
    const sprite = new PIXI.Sprite(tex) as PaperParticleSprite;
    resetParticle(sprite, true);
    particleContainer.addChild(sprite);
    particles.push(sprite);
  }

  const tickerFn = (delta: number) => {
    for (const p of particles) {
      p.y += p.vy * delta;
      p.swayPhase += p.swaySpeed * delta;
      p.x = p.baseX + Math.sin(p.swayPhase) * p.swayAmp;
      p.rotation += p.rotSpeed * delta;
      p.flipPhase += p.flipSpeed * delta;
      p.scale.x = p.baseScale * Math.cos(p.flipPhase);

      if (p.y > stageHeight + 40 * resRatio) {
        resetParticle(p, false);
      }
    }
  };

  pixiStage.registerAnimation(
    {
      setStartState: () => {},
      setEndState: () => {},
      tickerFunc: tickerFn,
    },
    tickerKey,
  );

  return { container, tickerKey };
};

registerPerform('paper', {
  fg: () => pixiPaper('paper-foreground-ticker', 'foreground', 60, 1.0),
  bg: () => pixiPaper('paper-background-ticker', 'background', 110, 0.7),
});
