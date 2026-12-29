/**
 * Procedural SVG balloon & outline renderer + FFD rich text parser/animator.
 * Supports all 20+ FFD comic balloon shapes, deterministic seed jitter, directional tails,
 * comic flicker outlines, and <FONT>, <TYPE>, <RUBY>, <BR>, <IMG>, <B> + inline pause markers.
 */

import { hashString, mulberry32, parseFfdColor } from './types';

export interface ParsedTextChunk {
  kind: 'char' | 'br' | 'img' | 'pause' | 'ruby';
  text?: string;
  rubyText?: string;
  src?: string;
  fontSize: number;
  fontFace: string;
  color: string;
  bold: boolean;
  intervalMs: number;
  speedMs: number;
  style: string; // Normal|Fade|Jump|Bang|Spit|Wave|Spring
  pauseMs?: number;
  delayMs: number;
}

const FONT_STACK: Record<string, string> = {
  G: '"OPPOSans", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif',
  MSG: '"OPPOSans", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif',
  M: '"Source Han Serif SC", "SimSun", "STSong", "Noto Serif SC", serif',
  MSM: '"Source Han Serif SC", "SimSun", "STSong", "Noto Serif SC", serif',
  C: '"ResourceHanRoundedCN", "OPPOSans", "Microsoft YaHei", sans-serif',
  HUTO: '"KaiTi", "STKaiti", "Source Han Serif SC", serif',
  KOIN: '"FangSong", "STFangsong", "SimSun", serif',
  KOTO: '"ResourceHanRoundedCN", "OPPOSans", "Microsoft YaHei", sans-serif',
  SANA: '"ResourceHanRoundedCN", "OPPOSans", "Microsoft YaHei", sans-serif',
};

export function mapFontFace(face?: string): string {
  const key = (face || 'C').trim().toUpperCase();
  return FONT_STACK[key] || FONT_STACK.C;
}

function parseTagAttrs(attrStr: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:'([^']*)'|"([^"]*)"|([^\s>]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrStr))) {
    out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return out;
}

/**
 * Resolve FFD rich text tags + silent inline pause markers into timed typing chunks.
 * Bare ASCII `,` and `.` outside numbers (`3.14`) and English words are FFD pause markers.
 */
export function parseFfdRichText(
  rawText: string,
  baseTag?: string,
  resolveAsset?: (path: string) => string,
): { chunks: ParsedTextChunk[]; totalDurationMs: number; plainText: string } {
  const full = `${baseTag || ''}${rawText || ''}`;
  const chunks: ParsedTextChunk[] = [];
  const plainParts: string[] = [];

  interface StyleFrame {
    fontSize: number;
    fontFace: string;
    color: string;
    bold: boolean;
    intervalMs: number;
    speedMs: number;
    style: string;
  }

  const baseFrame: StyleFrame = {
    fontSize: 16,
    fontFace: 'C',
    color: '#221c18',
    bold: false,
    intervalMs: 42,
    speedMs: 120,
    style: 'Normal',
  };
  const fontStack: Array<Partial<StyleFrame>> = [];
  const typeStack: Array<Partial<StyleFrame>> = [];
  let cur: StyleFrame = { ...baseFrame };
  let elapsed = 0;

  const rebuildFromStacks = () => {
    cur = { ...baseFrame };
    for (const f of fontStack) Object.assign(cur, f);
    for (const t of typeStack) Object.assign(cur, t);
  };

  const re = /(<\/?[A-Za-z][^>]*>)/g;
  let pos = 0;
  let m: RegExpExecArray | null;
  const pushPlainText = (seg: string) => {
    let i = 0;
    while (i < seg.length) {
      const ch = seg[i];
      // Inline FFD pause markers: bare `,` or `.` NOT flanked by digits/ASCII word chars
      if (ch === '.' || ch === ',') {
        const prev = i > 0 ? seg[i - 1] : '';
        const next = i + 1 < seg.length ? seg[i + 1] : '';
        const isNumber = /\d/.test(prev) && /\d/.test(next);
        const isAsciiWord = /[A-Za-z]/.test(prev) && /[A-Za-z]/.test(next);
        if (!isNumber && !isAsciiWord) {
          const pMs = ch === '.' ? 180 : 100;
          chunks.push({
            kind: 'pause',
            fontSize: cur.fontSize,
            fontFace: cur.fontFace,
            color: cur.color,
            bold: cur.bold,
            intervalMs: cur.intervalMs,
            speedMs: cur.speedMs,
            style: cur.style,
            pauseMs: pMs,
            delayMs: elapsed,
          });
          elapsed += pMs;
          i++;
          continue;
        }
      }
      chunks.push({
        kind: 'char',
        text: ch,
        fontSize: cur.fontSize,
        fontFace: cur.fontFace,
        color: cur.color,
        bold: cur.bold,
        intervalMs: cur.intervalMs,
        speedMs: cur.speedMs,
        style: cur.style,
        delayMs: elapsed,
      });
      plainParts.push(ch);
      elapsed += Math.max(8, cur.intervalMs);
      i++;
    }
  };

  while ((m = re.exec(full))) {
    if (m.index > pos) {
      pushPlainText(full.slice(pos, m.index));
    }
    const tag = m[1];
    const closeMatch = /^<\/([A-Za-z]+)/.exec(tag);
    if (closeMatch) {
      const tname = closeMatch[1].toLowerCase();
      if (tname === 'font') fontStack.pop();
      else if (tname === 'type') typeStack.pop();
      else if (tname === 'b') cur.bold = false;
      rebuildFromStacks();
    } else {
      const openMatch = /^<([A-Za-z]+)([^>]*)>/.exec(tag);
      if (openMatch) {
        const tname = openMatch[1].toLowerCase();
        const attrs = parseTagAttrs(openMatch[2]);
        if (tname === 'br') {
          chunks.push({
            kind: 'br',
            fontSize: cur.fontSize,
            fontFace: cur.fontFace,
            color: cur.color,
            bold: cur.bold,
            intervalMs: cur.intervalMs,
            speedMs: cur.speedMs,
            style: cur.style,
            delayMs: elapsed,
          });
          plainParts.push('\n');
        } else if (tname === 'b') {
          fontStack.push({ bold: true });
          rebuildFromStacks();
        } else if (tname === 'font') {
          const patch: Partial<StyleFrame> = {};
          if (attrs.size) {
            const sz = parseFloat(attrs.size);
            if (Number.isFinite(sz) && sz > 0) patch.fontSize = sz;
          }
          if (attrs.face) patch.fontFace = attrs.face;
          if (attrs.color) patch.color = parseFfdColor(attrs.color, cur.color);
          fontStack.push(patch);
          rebuildFromStacks();
        } else if (tname === 'type') {
          const patch: Partial<StyleFrame> = {};
          if (attrs.interval) {
            if (attrs.interval.endsWith('%')) {
              const pct = parseFloat(attrs.interval) / 100;
              if (Number.isFinite(pct)) patch.intervalMs = Math.max(8, cur.intervalMs * pct);
            } else {
              const iv = parseFloat(attrs.interval);
              if (Number.isFinite(iv)) patch.intervalMs = Math.max(0, iv);
            }
          }
          if (attrs.speed) {
            const sp = parseFloat(attrs.speed);
            if (Number.isFinite(sp)) patch.speedMs = Math.max(20, sp);
          }
          if (attrs.style) patch.style = attrs.style;
          typeStack.push(patch);
          rebuildFromStacks();
        } else if (tname === 'ruby') {
          // Consume until </RUBY>
          const closeIdx = full.toLowerCase().indexOf('</ruby>', re.lastIndex);
          if (closeIdx !== -1) {
            const inner = full.slice(re.lastIndex, closeIdx);
            chunks.push({
              kind: 'ruby',
              text: inner,
              rubyText: attrs.text || '',
              fontSize: cur.fontSize,
              fontFace: cur.fontFace,
              color: cur.color,
              bold: cur.bold,
              intervalMs: cur.intervalMs,
              speedMs: cur.speedMs,
              style: cur.style,
              delayMs: elapsed,
            });
            plainParts.push(inner);
            elapsed += Math.max(16, cur.intervalMs * inner.length);
            re.lastIndex = closeIdx + 7;
          }
        } else if (tname === 'img') {
          const rawSrc = attrs.src || '';
          const src = resolveAsset ? resolveAsset(rawSrc) : rawSrc;
          chunks.push({
            kind: 'img',
            src,
            fontSize: cur.fontSize,
            fontFace: cur.fontFace,
            color: cur.color,
            bold: cur.bold,
            intervalMs: cur.intervalMs,
            speedMs: cur.speedMs,
            style: cur.style,
            delayMs: elapsed,
          });
          elapsed += 60;
        }
      }
    }
    pos = re.lastIndex;
  }
  if (pos < full.length) {
    pushPlainText(full.slice(pos));
  }

  return {
    chunks,
    totalDurationMs: elapsed + 160,
    plainText: plainParts.join('').trim(),
  };
}

/** Smooth closed quadratic Bézier path through points. */
function smoothClosedPath(pts: Array<[number, number]>): string {
  const n = pts.length;
  if (n < 3) return '';
  const mx = (pts[n - 1][0] + pts[0][0]) * 0.5;
  const my = (pts[n - 1][1] + pts[0][1]) * 0.5;
  let d = `M ${mx.toFixed(1)} ${my.toFixed(1)} `;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const nxt = pts[(i + 1) % n];
    const nx = (p[0] + nxt[0]) * 0.5;
    const ny = (p[1] + nxt[1]) * 0.5;
    d += `Q ${p[0].toFixed(1)} ${p[1].toFixed(1)} ${nx.toFixed(1)} ${ny.toFixed(1)} `;
  }
  return d + 'Z';
}

function polyPath(pts: Array<[number, number]>): string {
  if (pts.length < 3) return '';
  return 'M ' + pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L ') + ' Z';
}

/** Generate SVG path string for all FFD comic balloon shapes inside a box of (w, h) centered at (0, 0). */
export function buildBalloonPath(shapeRaw: string, w: number, h: number, seed = 1): string {
  const shape = (shapeRaw || 'PolyRect').toLowerCase();
  const hw = Math.max(16, w * 0.5);
  const hh = Math.max(14, h * 0.5);
  const rng = mulberry32(seed || hashString(shape + w + h));

  const radial = (
    count: number,
    jitterFn: (i: number, a: number) => number,
    smooth = true,
  ): string => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const r = jitterFn(i, a);
      pts.push([Math.cos(a) * hw * r, Math.sin(a) * hh * r]);
    }
    return smooth ? smoothClosedPath(pts) : polyPath(pts);
  };

  const rectPoints = (jit = 0, seg = 6, round = 0.14): Array<[number, number]> => {
    const rx = hw * (1 - round);
    const ry = hh * (1 - round);
    const pts: Array<[number, number]> = [];
    // top
    for (let i = 0; i <= seg; i++) {
      const t = i / seg;
      pts.push([-rx + t * rx * 2, -hh + (rng() - 0.5) * jit]);
    }
    // right
    for (let i = 1; i <= seg; i++) {
      const t = i / seg;
      pts.push([hw + (rng() - 0.5) * jit, -ry + t * ry * 2]);
    }
    // bottom
    for (let i = 1; i <= seg; i++) {
      const t = i / seg;
      pts.push([rx - t * rx * 2, hh + (rng() - 0.5) * jit]);
    }
    // left
    for (let i = 1; i < seg; i++) {
      const t = i / seg;
      pts.push([-hw + (rng() - 0.5) * jit, ry - t * ry * 2]);
    }
    return pts;
  };

  switch (shape) {
    case 'rectangle':
      return polyPath([
        [-hw, -hh],
        [hw, -hh],
        [hw, hh],
        [-hw, hh],
      ]);
    case 'polyrect':
    case 'bale':
      return smoothClosedPath(rectPoints(Math.min(hw, hh) * 0.08, 4, 0.22));
    case 'flickerrect':
      return polyPath(rectPoints(Math.min(hw, hh) * 0.14, 8, 0.08));
    case 'ellipse':
    case 'ball':
      return radial(24, () => 1.0, true);
    case 'wormellipse':
      return radial(28, (i) => 0.96 + (i % 2 === 0 ? 0.045 : -0.045) + (rng() - 0.5) * 0.03, true);
    case 'rippleellipse':
      return radial(32, (_i, a) => 0.94 + 0.06 * Math.sin(a * 9 + seed), true);
    case 'flickerellipse':
      return radial(32, () => 0.9 + rng() * 0.16, false);
    case 'dumpling':
    case 'clay':
    case 'potato':
      return radial(18, (_i, a) => 0.9 + 0.1 * Math.sin(a * 3 + seed) + (rng() - 0.5) * 0.08, true);
    case 'rock':
    case 'ice':
      return radial(14, () => 0.84 + rng() * 0.2, false);
    case 'cloud':
    case 'mist':
    case 'pool':
    case 'cocoon':
      return radial(24, (i) => (i % 2 === 0 ? 1.02 : 0.86) + (rng() - 0.5) * 0.05, true);
    case 'fatstar':
    case 'strike':
    case 'lackellipse':
    case 'splashellipse': {
      const spikes = shape === 'strike' ? 22 : shape === 'fatstar' ? 14 : 18;
      return radial(
        spikes,
        (i) => (i % 2 === 0 ? 1.08 + rng() * 0.14 : 0.78 + rng() * 0.08),
        false,
      );
    }
    default:
      return smoothClosedPath(rectPoints(Math.min(hw, hh) * 0.06, 4, 0.2));
  }
}

/** Generate directional speech tail triangle SVG path attached seamlessly to balloon edge. */
export function buildTailPath(tailRaw: string | number | undefined, w: number, h: number): string {
  if (tailRaw == null) return '';
  const s = String(tailRaw).trim().toLowerCase();
  if (!s || s === 'none' || s === 'false') return '';
  const deg = parseFloat(s);
  if (!Number.isFinite(deg)) return '';
  const rad = ((deg - 90) * Math.PI) / 180;
  const hw = w * 0.48;
  const hh = h * 0.48;
  const edgeX = Math.cos(rad) * hw;
  const edgeY = Math.sin(rad) * hh;
  const baseX = edgeX * 0.72;
  const baseY = edgeY * 0.72;
  const tipX = edgeX + Math.cos(rad) * 26;
  const tipY = edgeY + Math.sin(rad) * 26;
  const perpX = -Math.sin(rad) * 11;
  const perpY = Math.cos(rad) * 11;
  return `M ${(baseX + perpX).toFixed(1)} ${(baseY + perpY).toFixed(1)} L ${tipX.toFixed(1)} ${tipY.toFixed(1)} L ${(baseX - perpX).toFixed(1)} ${(baseY - perpY).toFixed(1)} Z`;
}

/** Generate comic panel border SVG path (`CreateOutline` Flicker/Fade). */
export function buildOutlineSvg(
  w: number,
  h: number,
  thick: number,
  color: string,
  shape: string,
  seed: number,
): string {
  const pad = Math.max(2, thick);
  const isFlicker = (shape || 'Flicker').toLowerCase().includes('flicker');
  const rng = mulberry32(seed || 77);
  const segs = isFlicker ? Math.max(8, Math.floor((w + h) / 70)) : 1;
  const jitter = isFlicker ? Math.min(2.2, thick * 0.5) : 0;

  const edges: Array<Array<[number, number]>> = [];
  const makeEdge = (x0: number, y0: number, x1: number, y1: number) => {
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const x = x0 + (x1 - x0) * t + (i === 0 || i === segs ? 0 : (rng() - 0.5) * jitter * 2);
      const y = y0 + (y1 - y0) * t + (i === 0 || i === segs ? 0 : (rng() - 0.5) * jitter * 2);
      pts.push([x, y]);
    }
    edges.push(pts);
  };
  makeEdge(pad, pad, w - pad, pad);
  makeEdge(w - pad, pad, w - pad, h - pad);
  makeEdge(w - pad, h - pad, pad, h - pad);
  makeEdge(pad, h - pad, pad, pad);

  const d = edges
    .map((e) => 'M ' + e.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L '))
    .join(' ');
  const sw = Math.max(1.5, thick);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="position:absolute;inset:0;pointer-events:none;overflow:visible;">
    <path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" />
  </svg>`;
}
