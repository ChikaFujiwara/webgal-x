/**
 * Canvas 2D particle & full-screen visual effects renderer for FFD System 5.010 CreateEffect().
 * Supports: LightNoise, DarkNoise, Fall (snow/petals/leaves), Rain, Ice, Punch, Flash, Negative.
 */

import { FFD_STAGE_H, FFD_STAGE_W, FfdNodeData } from './types';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  rot: number;
  vrot: number;
  life: number;
  maxLife: number;
}

interface EffectInstance {
  name: string;
  effectName: string;
  w: number;
  h: number;
  particles: Particle[];
  seed: number;
  lastUpdate: number;
  startedAt: number;
}

export class FfdEffectsCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private instances = new Map<string, EffectInstance>();
  private spriteCache = new Map<string, HTMLImageElement>();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.canvas.width = FFD_STAGE_W;
    this.canvas.height = FFD_STAGE_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to acquire 2D context for FFD effects canvas');
    this.ctx = ctx;
  }

  private getSprite(path: string): HTMLImageElement | null {
    const existing = this.spriteCache.get(path);
    if (existing) return existing.complete && existing.naturalWidth > 0 ? existing : null;
    const img = new Image();
    img.src = path;
    this.spriteCache.set(path, img);
    return null;
  }

  private ensureInstance(node: FfdNodeData, now: number): EffectInstance {
    let inst = this.instances.get(node.name);
    if (inst && inst.effectName === (node.effectName || '')) return inst;
    const eff = node.effectName || '';
    const low = eff.toLowerCase();
    const w = node.w || FFD_STAGE_W;
    const h = node.h || FFD_STAGE_H;
    const particles: Particle[] = [];
    const count = low.includes('rain')
      ? 90
      : low.includes('fall')
        ? 55
        : low.includes('ice')
          ? 28
          : low.includes('noise')
            ? 45
            : low.includes('punch')
              ? 18
              : 0;
    for (let i = 0; i < count; i++) {
      if (low.includes('rain')) {
        particles.push({
          x: Math.random() * w,
          y: Math.random() * h,
          vx: -60 - Math.random() * 40,
          vy: 520 + Math.random() * 260,
          size: 16 + Math.random() * 22,
          alpha: 0.28 + Math.random() * 0.4,
          rot: 0,
          vrot: 0,
          life: 1,
          maxLife: 1,
        });
      } else if (low.includes('fall')) {
        particles.push({
          x: Math.random() * w,
          y: Math.random() * h,
          vx: -25 + Math.random() * 50,
          vy: 38 + Math.random() * 58,
          size: 4 + Math.random() * 8,
          alpha: 0.4 + Math.random() * 0.55,
          rot: Math.random() * Math.PI * 2,
          vrot: -1 + Math.random() * 2,
          life: 1,
          maxLife: 1,
        });
      } else if (low.includes('ice')) {
        particles.push({
          x: Math.random() * w,
          y: Math.random() * h,
          vx: -10 + Math.random() * 20,
          vy: 8 + Math.random() * 20,
          size: 10 + Math.random() * 24,
          alpha: 0.2 + Math.random() * 0.35,
          rot: Math.random() * Math.PI * 2,
          vrot: -0.5 + Math.random(),
          life: 1,
          maxLife: 1,
        });
      } else if (low.includes('noise')) {
        particles.push({
          x: Math.random() * w,
          y: Math.random() * h,
          vx: 0,
          vy: 0,
          size: 20 + Math.random() * 70,
          alpha: 0.08 + Math.random() * 0.24,
          rot: 0,
          vrot: 0,
          life: Math.random(),
          maxLife: 0.5 + Math.random() * 0.8,
        });
      } else if (low.includes('punch')) {
        const a = (i / Math.max(1, count)) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
        particles.push({
          x: w * 0.5,
          y: h * 0.5,
          vx: Math.cos(a) * (350 + Math.random() * 350),
          vy: Math.sin(a) * (350 + Math.random() * 350),
          size: 6 + Math.random() * 14,
          alpha: 0.9,
          rot: a,
          vrot: 0,
          life: 0,
          maxLife: 0.45 + Math.random() * 0.25,
        });
      }
    }
    inst = {
      name: node.name,
      effectName: eff,
      w,
      h,
      particles,
      seed: Math.random() * 1000,
      lastUpdate: now,
      startedAt: now,
    };
    this.instances.set(node.name, inst);
    return inst;
  }

  public render(nodes: FfdNodeData[], now: number): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, FFD_STAGE_W, FFD_STAGE_H);
    const activeNames = new Set<string>();

    for (const node of nodes) {
      if (node.type !== 'effect' || !node.visible || !node.entered || node.alpha <= 0.005) continue;
      activeNames.add(node.name);
      const inst = this.ensureInstance(node, now);
      const dt = Math.min(0.05, Math.max(0, (now - inst.lastUpdate) / 1000));
      inst.lastUpdate = now;

      const low = inst.effectName.toLowerCase();
      ctx.save();
      ctx.globalAlpha = node.alpha;
      ctx.translate(node.x, node.y);

      if (low.includes('rain')) {
        ctx.strokeStyle = 'rgba(215, 232, 255, 0.72)';
        ctx.lineWidth = 1.4;
        for (const p of inst.particles) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          if (p.y > inst.h + 30) {
            p.y = -20;
            p.x = Math.random() * (inst.w + 140);
          }
          if (p.x < -30) p.x += inst.w + 60;
          ctx.globalAlpha = node.alpha * p.alpha;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x + p.vx * 0.04, p.y + p.vy * 0.04);
          ctx.stroke();
        }
      } else if (low.includes('fall')) {
        const snowSprite = this.getSprite('./game/ffd/general/effect/snow.webp');
        for (const p of inst.particles) {
          p.x += (p.vx + Math.sin(now * 0.001 + p.rot) * 18) * dt;
          p.y += p.vy * dt;
          p.rot += p.vrot * dt;
          if (p.y > inst.h + 20) {
            p.y = -15;
            p.x = Math.random() * inst.w;
          }
          if (p.x < -20) p.x = inst.w + 10;
          if (p.x > inst.w + 20) p.x = -10;
          ctx.globalAlpha = node.alpha * p.alpha;
          if (snowSprite) {
            ctx.drawImage(snowSprite, p.x - p.size, p.y - p.size, p.size * 2, p.size * 2);
          } else {
            ctx.fillStyle = 'rgba(255,255,255,0.92)';
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size * 0.45, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else if (low.includes('ice')) {
        for (const p of inst.particles) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.rot += p.vrot * dt;
          if (p.y > inst.h + 30) {
            p.y = -20;
            p.x = Math.random() * inst.w;
          }
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.globalAlpha = node.alpha * p.alpha;
          ctx.strokeStyle = 'rgba(200, 238, 255, 0.85)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(0, -p.size);
          ctx.lineTo(p.size * 0.5, 0);
          ctx.lineTo(0, p.size);
          ctx.lineTo(-p.size * 0.5, 0);
          ctx.closePath();
          ctx.stroke();
          ctx.restore();
        }
      } else if (low.includes('lightnoise') || low.includes('darknoise')) {
        const isDark = low.includes('darknoise');
        for (const p of inst.particles) {
          p.life += dt;
          if (p.life > p.maxLife) {
            p.life = 0;
            p.x = Math.random() * inst.w;
            p.y = Math.random() * inst.h;
          }
          const k = Math.sin((p.life / p.maxLife) * Math.PI);
          ctx.globalAlpha = node.alpha * p.alpha * k;
          const grad = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, p.size);
          if (isDark) {
            grad.addColorStop(0, 'rgba(25,20,35,0.55)');
            grad.addColorStop(1, 'rgba(25,20,35,0)');
          } else {
            grad.addColorStop(0, 'rgba(255,252,235,0.85)');
            grad.addColorStop(1, 'rgba(255,252,235,0)');
          }
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (low.includes('punch')) {
        const elapsed = (now - inst.startedAt) / 1000;
        const cx = inst.w * 0.5;
        const cy = inst.h * 0.5;
        // Comic impact lines radiating from center
        if (elapsed < 0.7) {
          const fade = Math.max(0, 1 - elapsed / 0.7);
          ctx.strokeStyle = `rgba(255, 255, 255, ${(0.85 * fade).toFixed(3)})`;
          ctx.lineWidth = 3 * fade;
          for (const p of inst.particles) {
            const d0 = 40 + elapsed * 180;
            const d1 = d0 + 180 + p.size * 8;
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(p.rot) * d0, cy + Math.sin(p.rot) * d0);
            ctx.lineTo(cx + Math.cos(p.rot) * d1, cy + Math.sin(p.rot) * d1);
            ctx.stroke();
          }
        }
      } else if (low.includes('negative')) {
        ctx.globalCompositeOperation = 'difference';
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, inst.w, inst.h);
      }

      ctx.restore();
    }

    for (const k of Array.from(this.instances.keys())) {
      if (!activeNames.has(k)) this.instances.delete(k);
    }
  }

  public clear(): void {
    this.instances.clear();
    this.ctx.clearRect(0, 0, FFD_STAGE_W, FFD_STAGE_H);
  }
}
