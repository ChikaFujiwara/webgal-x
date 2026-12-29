import * as PIXI from 'pixi.js';
import { registerPerform } from '@/Core/util/pixiPerformManager/pixiPerformManager';
import { WebGAL } from '@/Core/WebGAL';
import { SCREEN_CONSTANTS } from '@/Core/util/constants';

type ContainerType = 'foreground' | 'background';

interface LightParticleSprite extends PIXI.Sprite {
  vy: number;
  baseX: number;
  swayAmp: number;
  swaySpeed: number;
  swayPhase: number;
  pulseSpeed: number;
  pulsePhase: number;
  minAlpha: number;
  maxAlpha: number;
}

const ORB_SIZE = 64;
const ORB_COLORS: Array<{ core: string; mid: string; edge: string }> = [
  { core: 'rgba(255, 252, 240, 1)', mid: 'rgba(255, 244, 210, 0.55)', edge: 'rgba(255, 240, 190, 0)' },
  { core: 'rgba(255, 245, 210, 1)', mid: 'rgba(255, 218, 130, 0.52)', edge: 'rgba(255, 200, 90, 0)' },
  { core: 'rgba(235, 250, 255, 1)', mid: 'rgba(190, 232, 255, 0.48)', edge: 'rgba(170, 220, 255, 0)' },
];

function createLightAtlasCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = ORB_SIZE * ORB_COLORS.length;
  canvas.height = ORB_SIZE;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ORB_COLORS.forEach((palette, index) => {
      const cx = index * ORB_SIZE + ORB_SIZE / 2;
      const cy = ORB_SIZE / 2;
      const r = ORB_SIZE / 2 - 2;
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      grad.addColorStop(0, palette.core);
      grad.addColorStop(0.28, palette.mid);
      grad.addColorStop(1, palette.edge);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  return canvas;
}

const pixiLight = (tickerKey: string, containerType: ContainerType, maxNumber: number, scale: number) => {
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
    rotation: false,
    alpha: true,
    uvs: false,
  });
  container.addChild(particleContainer);

  // 每次创建独立 BaseTexture，避免 pixiInit 调用 destroy({ baseTexture: true }) 后污染下次复用
  const atlasCanvas = createLightAtlasCanvas();
  const baseTexture = PIXI.BaseTexture.from(atlasCanvas);
  const textures = ORB_COLORS.map(
    (_, idx) => new PIXI.Texture(baseTexture, new PIXI.Rectangle(idx * ORB_SIZE, 0, ORB_SIZE, ORB_SIZE)),
  );

  const particles: LightParticleSprite[] = [];

  const resetParticle = (p: LightParticleSprite, isInitialSpawn = false) => {
    const randomScale = 0.35 + Math.random() * 0.75;
    p.scale.set(scale * resRatio * randomScale);
    p.anchor.set(0.5);

    p.baseX = Math.random() * stageWidth;
    p.x = p.baseX;
    p.y = isInitialSpawn ? Math.random() * stageHeight : stageHeight + Math.random() * 60 * resRatio + p.height;

    p.vy = -(0.35 + Math.random() * 0.95) * resRatio;
    p.swayAmp = (10 + Math.random() * 28) * resRatio;
    p.swaySpeed = 0.012 + Math.random() * 0.02;
    p.swayPhase = Math.random() * Math.PI * 2;
    p.pulseSpeed = 0.025 + Math.random() * 0.035;
    p.pulsePhase = Math.random() * Math.PI * 2;
    p.minAlpha = 0.25;
    p.maxAlpha = 0.7 + Math.random() * 0.25;
    p.alpha = p.minAlpha + (p.maxAlpha - p.minAlpha) * (0.5 + 0.5 * Math.sin(p.pulsePhase));
  };

  for (let i = 0; i < maxNumber; i++) {
    const tex = textures[i % textures.length];
    const sprite = new PIXI.Sprite(tex) as LightParticleSprite;
    resetParticle(sprite, true);
    particleContainer.addChild(sprite);
    particles.push(sprite);
  }

  const tickerFn = (delta: number) => {
    for (const p of particles) {
      p.y += p.vy * delta;
      p.swayPhase += p.swaySpeed * delta;
      p.x = p.baseX + Math.sin(p.swayPhase) * p.swayAmp;
      p.pulsePhase += p.pulseSpeed * delta;
      const t = 0.5 + 0.5 * Math.sin(p.pulsePhase);
      p.alpha = p.minAlpha + (p.maxAlpha - p.minAlpha) * t;

      if (p.y < -p.height) {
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

registerPerform('light', {
  fg: () => pixiLight('light-foreground-ticker', 'foreground', 35, 1.0),
  bg: () => pixiLight('light-background-ticker', 'background', 75, 0.6),
});
