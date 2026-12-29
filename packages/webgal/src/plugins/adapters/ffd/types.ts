/**
 * Shared types, easing curves, color parsers, and wildcard path matching for FFD System 5.010.
 */

export const FFD_STAGE_W = 800;
export const FFD_STAGE_H = 600;

export type FfdNodeType =
  | 'node'
  | 'window'
  | 'outline'
  | 'frame'
  | 'image'
  | 'color'
  | 'balloon'
  | 'text'
  | 'effect'
  | 'animation'
  | 'mask'
  | 'object';

export interface FfdTween {
  id: string;
  action: 'enter' | 'exit' | 'move' | 'shake' | 'bspline' | 'zoom' | 'rotate' | 'opaque' | 'transform' | 'transit';
  startTime: number;
  duration: number;
  step: string;
  effect?: string;
  from: Record<string, any>;
  to: Record<string, any>;
  points?: Array<{ x: number; y: number }>;
  interval?: number;
  done?: boolean;
}

export interface FfdNodeData {
  name: string;
  type: FfdNodeType;
  parent: string;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  ox: number | string;
  oy: number | string;
  xRaw?: string;
  yRaw?: string;
  oxExplicit?: boolean;
  oyExplicit?: boolean;
  sx: number;
  sy: number;
  angle: number;
  alpha: number; // 0..1
  visible: boolean;
  entered: boolean;
  blend: string;
  // Type-specific
  image?: string;
  natW?: number;
  natH?: number;
  color?: string;
  srcX?: number;
  srcY?: number;
  srcW?: number;
  srcH?: number;
  // Outline / frame
  outlineThick?: number;
  outlineColor?: string;
  outlineShape?: string;
  outlineBlend?: string;
  // Balloon / text
  text?: string;
  shape?: string;
  tail?: string | number;
  rimShape?: string;
  rimColor?: string;
  bodyColor?: string;
  seed?: number;
  padding?: string | number;
  textBase?: string;
  textEnter?: string;
  textLineSpace?: number;
  textHAlign?: string;
  speakerId?: string;
  // Effect
  effectName?: string;
  effectArgs?: Record<string, any>;
  // Transform state (curtain/hole/wipe/shakeVLine)
  transformEffect?: string;
  transformProgress?: number; // 0 = intact, 1 = hidden/transformed
  // Transit state
  transitImage?: string;
  transitProgress?: number;
  // Object / actor class
  className?: string;
  classArgs?: Record<string, any>;
  // Typing state for balloons/text
  typingStartedAt?: number;
  typingDone?: boolean;
  // Active tweens
  tweens: FfdTween[];
}

export function evalEasing(t: number, step?: string): number {
  const x = Math.max(0, Math.min(1, t));
  switch ((step || 'Linear').toLowerCase()) {
    case 'accsin':
      return 1 - Math.cos((x * Math.PI) / 2);
    case 'decsin':
      return Math.sin((x * Math.PI) / 2);
    case 'acc2':
      return x * x;
    case 'acc3':
      return x * x * x;
    case 'acc4':
      return x * x * x * x;
    case 'acc5':
      return x * x * x * x * x;
    case 'dec2':
      return 1 - (1 - x) * (1 - x);
    case 'dec3':
      return 1 - Math.pow(1 - x, 3);
    case 'dec4':
      return 1 - Math.pow(1 - x, 4);
    case 'dec5':
      return 1 - Math.pow(1 - x, 5);
    case 'accsig':
    case 'accdec2':
      return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
    default:
      return x;
  }
}

export function parseFfdColor(raw: any, fallback = 'rgba(255,255,255,1)'): string {
  if (raw == null || raw === '') return fallback;
  if (typeof raw === 'string') {
    const s = raw.trim();
    const low = s.toLowerCase();
    if (low === 'white') return 'rgba(255,255,255,1)';
    if (low === 'black') return 'rgba(0,0,0,1)';
    if (low === 'red') return 'rgba(255,0,0,1)';
    if (low === 'blue') return 'rgba(0,0,255,1)';
    if (low === 'green') return 'rgba(0,128,0,1)';
    if (low === 'yellow') return 'rgba(255,255,0,1)';
    if (low === 'gray' || low === 'grey') return 'rgba(128,128,128,1)';
    if (low === 'transparent' || low === 'none') return 'rgba(0,0,0,0)';
    if (low.startsWith('rgba(') || low.startsWith('rgb(')) return s;
    if (s.startsWith('#')) {
      const hex = s.slice(1);
      if (hex.length === 8) {
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        const a = parseInt(hex.slice(6, 8), 16) / 255;
        return `rgba(${r},${g},${b},${a.toFixed(3)})`;
      }
      if (hex.length === 6) {
        const r = parseInt(hex.slice(0, 2), 16);
        const g = parseInt(hex.slice(2, 4), 16);
        const b = parseInt(hex.slice(4, 6), 16);
        return `rgba(${r},${g},${b},1)`;
      }
    }
    return s;
  }
  return fallback;
}

export function blendToCss(blend?: string): string {
  switch ((blend || 'Normal').toLowerCase()) {
    case 'add':
    case 'lineardodge':
      return 'lighter';
    case 'screen':
      return 'screen';
    case 'multiply':
      return 'multiply';
    case 'overlay':
      return 'overlay';
    case 'hardlight':
      return 'hard-light';
    case 'softlight':
      return 'soft-light';
    case 'darken':
      return 'darken';
    case 'lighten':
      return 'lighten';
    case 'difference':
      return 'difference';
    default:
      return 'normal';
  }
}

export function matchWildcard(pattern: string, name: string): boolean {
  if (!pattern) return false;
  const p = pattern.replace(/\\/g, '/').toLowerCase();
  const n = name.replace(/\\/g, '/').toLowerCase();
  if (p === '*' || p === '**') return true;
  if (!p.includes('*') && !p.includes('?')) return p === n;
  const reg = new RegExp(
    '^' +
      p
        .replace(/[.+^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')
        .replace(/\?/g, '.') +
      '$',
  );
  return reg.test(n);
}

/** Match children inside a node scope or global wildcard. */
export function selectNodes(nodes: Record<string, FfdNodeData>, pattern: string): FfdNodeData[] {
  const out: FfdNodeData[] = [];
  for (const node of Object.values(nodes)) {
    if (matchWildcard(pattern, node.name)) {
      out.push(node);
    }
  }
  return out;
}

/** Deterministic PRNG for procedural comic balloon shapes & flicker outlines. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function resolveOrigin(
  val: number | string | undefined,
  size: number,
  axis: 'x' | 'y',
): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const low = val.trim().toLowerCase();
    if (low === 'center' || low === 'middle') return size / 2;
    if (low === 'left' || low === 'top') return 0;
    if (low === 'right' || low === 'bottom') return size;
    const n = parseFloat(low);
    if (Number.isFinite(n)) return n;
  }
  return axis === 'x' ? 0 : 0;
}

export function resolveCoord(
  val: number | string | undefined,
  stageSize: number,
  fallback = 0,
): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const low = val.trim().toLowerCase();
    if (low === 'center' || low === 'middle') return stageSize / 2;
    if (low === 'left' || low === 'top') return 0;
    if (low === 'right' || low === 'bottom') return stageSize;
    const n = parseFloat(low);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function evalBSplinePoint(
  pts: Array<{ x: number; y: number }>,
  t: number,
): { x: number; y: number } {
  if (pts.length === 0) return { x: 0, y: 0 };
  if (pts.length === 1) return pts[0];
  if (pts.length === 2) {
    return {
      x: pts[0].x + (pts[1].x - pts[0].x) * t,
      y: pts[0].y + (pts[1].y - pts[0].y) * t,
    };
  }
  // Smooth Catmull-Rom / quadratic spline through control points
  const u = clamp(t, 0, 1) * (pts.length - 1);
  const i = Math.min(pts.length - 2, Math.floor(u));
  const f = u - i;
  const p0 = pts[Math.max(0, i - 1)];
  const p1 = pts[i];
  const p2 = pts[i + 1];
  const p3 = pts[Math.min(pts.length - 1, i + 2)];
  const f2 = f * f;
  const f3 = f2 * f;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * f +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * f2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * f3),
    y:
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * f +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * f2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * f3),
  };
}
