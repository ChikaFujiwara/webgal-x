/**
 * Hierarchical 800x600 DOM/SVG/Canvas scene graph for Littlewitch FFD System 5.010.
 * Handles: node/window clipping, frame+outline, image, color, balloon, text, effect, animation,
 * wildcards, z-sorting, Enter/Exit effects, Move/Shake/BSpline/Zoom/Rotate/Opaque/Transform/Transit,
 * and full JSON serialize/deserialize for WebGAL save/load snapshots.
 */

import {
  buildBalloonPath,
  buildOutlineSvg,
  buildTailPath,
  mapFontFace,
  parseFfdRichText,
  ParsedTextChunk,
} from './balloonRenderer';
import { FfdEffectsCanvas } from './effectsCanvas';
import {
  blendToCss,
  clamp,
  evalBSplinePoint,
  evalEasing,
  FFD_STAGE_H,
  FFD_STAGE_W,
  FfdNodeData,
  FfdNodeType,
  FfdTween,
  hashString,
  matchWildcard,
  parseFfdColor,
  resolveCoord,
  resolveOrigin,
  selectNodes,
} from './types';

function makeChunkSpan(chunk: ParsedTextChunk, nowElapsed: number, instant: boolean): HTMLElement {
  const sp = document.createElement('span');
  sp.style.fontSize = `${chunk.fontSize}px`;
  sp.style.fontFamily = mapFontFace(chunk.fontFace);
  sp.style.color = chunk.color;
  sp.style.fontWeight = chunk.bold ? '700' : '400';
  sp.style.display = 'inline-block';
  sp.style.whiteSpace = 'pre';
  sp.style.lineHeight = '1.25';

  const revealed = instant || nowElapsed >= chunk.delayMs;
  const age = instant ? 9999 : Math.max(0, nowElapsed - chunk.delayMs);
  const p = instant ? 1 : clamp(age / Math.max(1, chunk.speedMs), 0, 1);

  if (!revealed) {
    sp.style.opacity = '0';
    sp.style.visibility = 'hidden';
  } else {
    sp.style.visibility = 'visible';
    const style = (chunk.style || 'Normal').toLowerCase();
    if (style === 'fade') {
      sp.style.opacity = p.toFixed(3);
    } else if (style === 'jump') {
      const bounce = Math.sin(p * Math.PI) * (1 - p) * 10;
      sp.style.opacity = clamp(p * 3, 0, 1).toFixed(3);
      sp.style.transform = `translateY(${-bounce.toFixed(1)}px)`;
    } else if (style === 'bang') {
      const sc = 1 + (1 - evalEasing(p, 'Dec3')) * 0.65;
      sp.style.opacity = clamp(p * 4, 0, 1).toFixed(3);
      sp.style.transform = `scale(${sc.toFixed(3)})`;
    } else if (style === 'spit') {
      const sc = 0.35 + evalEasing(p, 'Dec3') * 0.65;
      sp.style.opacity = clamp(p * 4, 0, 1).toFixed(3);
      sp.style.transform = `scale(${sc.toFixed(3)})`;
    } else if (style === 'wave') {
      const dy = Math.sin(age * 0.015 + chunk.delayMs * 0.05) * 2.5;
      sp.style.opacity = clamp(p * 3, 0, 1).toFixed(3);
      sp.style.transform = `translateY(${dy.toFixed(1)}px)`;
    } else if (style === 'spring') {
      const sc = 1 + Math.sin(p * Math.PI * 2.5) * (1 - p) * 0.45;
      sp.style.opacity = clamp(p * 4, 0, 1).toFixed(3);
      sp.style.transform = `scale(${sc.toFixed(3)})`;
    } else {
      sp.style.opacity = '1';
    }
  }

  if (chunk.kind === 'ruby') {
    const ruby = document.createElement('ruby');
    ruby.textContent = chunk.text || '';
    const rt = document.createElement('rt');
    rt.textContent = chunk.rubyText || '';
    rt.style.fontSize = `${Math.max(9, Math.round(chunk.fontSize * 0.55))}px`;
    ruby.appendChild(rt);
    sp.appendChild(ruby);
  } else if (chunk.kind === 'img' && chunk.src) {
    const img = document.createElement('img');
    img.src = chunk.src;
    img.style.height = `${Math.round(chunk.fontSize * 1.25)}px`;
    img.style.verticalAlign = 'middle';
    img.style.display = 'inline-block';
    sp.appendChild(img);
  } else {
    sp.textContent = chunk.text || '';
  }
  return sp;
}

function computeClipPath(effect: string | undefined, progress: number): string {
  const p = clamp(progress, 0, 1);
  if (!effect || p <= 0.001) return 'none';
  const pct = (p * 100).toFixed(2);
  switch (effect.toLowerCase()) {
    case 'curtainup':
      return `inset(0 0 ${pct}% 0)`;
    case 'curtaindown':
      return `inset(${pct}% 0 0 0)`;
    case 'curtainleft':
    case 'linearleft':
    case 'shaveleft':
      return `inset(0 ${pct}% 0 0)`;
    case 'curtainright':
    case 'linearright':
      return `inset(0 0 0 ${pct}%)`;
    case 'linearup':
      return `inset(0 0 ${pct}% 0)`;
    case 'linearbottomleft':
      return `polygon(0 0, ${((1 - p) * 200).toFixed(1)}% 0, 0 ${((1 - p) * 200).toFixed(1)}%)`;
    case 'holecenter':
      return `circle(${((1 - p) * 75).toFixed(2)}% at 50% 50%)`;
    case 'fancenterdouble': {
      const w = (1 - p) * 50;
      return `inset(0 ${(50 - w).toFixed(2)}% 0 ${(50 - w).toFixed(2)}%)`;
    }
    case 'shakevline':
      return 'none';
    default:
      return 'none';
  }
}

export class FfdSceneGraph {
  private root: HTMLElement;
  private domLayer: HTMLElement;
  private effectsCanvas: FfdEffectsCanvas;
  private nodes: Record<string, FfdNodeData> = {};
  private domEls = new Map<string, HTMLElement>();
  private textCaches = new Map<string, { raw: string; parsed: ReturnType<typeof parseFfdRichText>; spans: Array<{ el: HTMLElement; chunk: ParsedTextChunk }> }>();
  private tweenSeq = 1;
  private resolveAsset: (raw: string) => string;

  constructor(root: HTMLElement, resolveAsset: (raw: string) => string) {
    this.root = root;
    this.resolveAsset = resolveAsset;

    this.domLayer = document.createElement('div');
    this.domLayer.className = 'ffd-dom-layer';
    this.domLayer.style.cssText = 'position:absolute;inset:0;width:800px;height:600px;overflow:hidden;pointer-events:none;';
    this.root.appendChild(this.domLayer);

    const fxCanvas = document.createElement('canvas');
    fxCanvas.className = 'ffd-effects-canvas';
    fxCanvas.style.cssText = 'position:absolute;inset:0;width:800px;height:600px;pointer-events:none;z-index:5000;';
    this.root.appendChild(fxCanvas);
    this.effectsCanvas = new FfdEffectsCanvas(fxCanvas);
  }

  public getNodes(): Record<string, FfdNodeData> {
    return this.nodes;
  }

  public clearAll(): void {
    this.nodes = {};
    for (const el of this.domEls.values()) {
      el.remove();
    }
    this.domEls.clear();
    this.textCaches.clear();
    this.effectsCanvas.clear();
  }

  public createNode(type: FfdNodeType, name: string, props: Record<string, any>): FfdNodeData {
    // Replace existing node with same name cleanly
    if (this.nodes[name]) {
      this.deleteExact(name);
    }

    const slash = name.lastIndexOf('/');
    const parent = slash >= 0 ? name.slice(0, slash) : '';
    const parentNode = parent ? this.nodes[parent] : undefined;
    const isChildOfStage = !parentNode;
    const refW = isChildOfStage ? FFD_STAGE_W : parentNode.w || FFD_STAGE_W;
    const refH = isChildOfStage ? FFD_STAGE_H : parentNode.h || FFD_STAGE_H;

    const w = Number(props.w ?? (type === 'color' || type === 'effect' ? refW : props.natW ?? 0));
    const h = Number(props.h ?? (type === 'color' || type === 'effect' ? refH : props.natH ?? 0));
    const x = resolveCoord(props.x, refW, type === 'image' && isChildOfStage ? FFD_STAGE_W / 2 : 0);
    const y = resolveCoord(props.y, refH, type === 'image' && isChildOfStage ? FFD_STAGE_H / 2 : 0);
    const alphaRaw = props.alpha;
    const alpha = alphaRaw == null ? 1 : Number(alphaRaw) > 1 ? Number(alphaRaw) / 100 : Number(alphaRaw);

    const node: FfdNodeData = {
      name,
      type,
      parent,
      x,
      y,
      z: Number(props.z ?? (type === 'balloon' || type === 'text' || type === 'object' ? 100 : type === 'outline' ? 51 : 50)),
      w,
      h,
      ox: props.ox ?? (type === 'image' && props.x == null ? 'Center' : type === 'balloon' ? 'Center' : 0),
      oy: props.oy ?? (type === 'image' && props.y == null ? 'Middle' : type === 'balloon' ? 'Middle' : 0),
      xRaw: typeof props.x === 'string' ? props.x : (type === 'image' && props.x == null ? 'Center' : undefined),
      yRaw: typeof props.y === 'string' ? props.y : (type === 'image' && props.y == null ? 'Middle' : undefined),
      oxExplicit: props.ox != null,
      oyExplicit: props.oy != null,
      sx: props.sx == null ? 1 : Number(props.sx),
      sy: props.sy == null ? 1 : Number(props.sy),
      angle: Number(props.angle ?? 0),
      alpha: clamp(Number.isFinite(alpha) ? alpha : 1, 0, 1),
      visible: true,
      entered: false,
      blend: String(props.blend ?? 'Normal'),
      image: props.image ? this.resolveAsset(String(props.image)) : undefined,
      natW: props.natW != null ? Number(props.natW) : undefined,
      natH: props.natH != null ? Number(props.natH) : undefined,
      color: props.color ? parseFfdColor(props.color) : undefined,
      srcX: props.srcX != null ? Number(props.srcX) : undefined,
      srcY: props.srcY != null ? Number(props.srcY) : undefined,
      srcW: props.srcW != null ? Number(props.srcW) : undefined,
      srcH: props.srcH != null ? Number(props.srcH) : undefined,
      outlineThick: props.outline_thick ?? props.thick ?? 3,
      outlineColor: parseFfdColor(props.outline_color ?? props.color, '#543210'),
      outlineShape: String(props.outline_shape ?? props.shape ?? 'Flicker'),
      outlineBlend: String(props.outline_blend ?? props.blend ?? 'Normal'),
      text: props.text != null ? String(props.text) : undefined,
      shape: String(props.shape ?? 'PolyRect'),
      tail: props.tail ?? 'None',
      rimShape: String(props.rim_shape ?? 'Fade'),
      rimColor: parseFfdColor(props.rim_color, '#1a1512'),
      bodyColor: parseFfdColor(props.body_color, 'rgba(255,255,255,0.94)'),
      seed: Number(props.seed ?? hashString(name)),
      padding: props.padding,
      textBase: props.text_base != null ? String(props.text_base) : undefined,
      textEnter: props.text_enter != null ? String(props.text_enter) : 'After',
      textLineSpace: props.text_line_space ?? props.line_space ?? 6,
      textHAlign: String(props.text_h_align ?? props.h_align ?? 'Center'),
      speakerId: props.id != null ? String(props.id) : undefined,
      effectName: props.effect != null ? String(props.effect) : undefined,
      effectArgs: props.effectArgs,
      className: props.className != null ? String(props.className) : undefined,
      classArgs: props.classArgs,
      tweens: [],
    };

    // Estimate balloon box size if omitted
    if (node.type === 'balloon' && (node.w <= 0 || node.h <= 0)) {
      const parsed = parseFfdRichText(node.text || '', node.textBase, this.resolveAsset);
      const lines = parsed.plainText.split('\n');
      const maxLen = Math.max(2, ...lines.map((l) => l.length));
      if (node.w <= 0) node.w = clamp(maxLen * 19 + 46, 110, 560);
      if (node.h <= 0) node.h = clamp(lines.length * 26 + 38, 66, 360);
    }

    this.nodes[name] = node;
    this.mountDomNode(node);
    return node;
  }

  private mountDomNode(node: FfdNodeData): void {
    const el = document.createElement('div');
    el.dataset.ffdName = node.name;
    el.dataset.ffdType = node.type;
    el.style.position = 'absolute';
    el.style.left = '0px';
    el.style.top = '0px';
    el.style.transformOrigin = '0 0';
    el.style.pointerEvents = 'none';
    el.style.display = 'none';

    if (node.type === 'window') {
      el.style.width = `${node.w || FFD_STAGE_W}px`;
      el.style.height = `${node.h || FFD_STAGE_H}px`;
      el.style.overflow = 'hidden';
    } else if (node.type === 'color') {
      el.style.width = `${node.w || FFD_STAGE_W}px`;
      el.style.height = `${node.h || FFD_STAGE_H}px`;
      el.style.backgroundColor = node.color || '#000000';
      const bm = blendToCss(node.blend);
      if (bm !== 'normal') el.style.mixBlendMode = bm;
    } else if (node.type === 'image' || node.type === 'frame') {
      const img = document.createElement('img');
      if (node.image) img.src = node.image;
      img.alt = '';
      img.draggable = false;
      img.style.cssText = 'display:block;max-width:none;max-height:none;user-select:none;';
      if (node.natW && node.natH) {
        img.width = node.natW;
        img.height = node.natH;
      }
      el.appendChild(img);
      const bm = blendToCss(node.blend);
      if (bm !== 'normal') el.style.mixBlendMode = bm;
      if (node.type === 'frame' && (node.outlineThick ?? 0) > 0) {
        const fw = node.w || node.natW || 0;
        const fh = node.h || node.natH || 0;
        if (fw > 0 && fh > 0) {
          const ol = document.createElement('div');
          ol.className = 'ffd-frame-outline';
          ol.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
          ol.innerHTML = buildOutlineSvg(fw, fh, node.outlineThick || 3, node.outlineColor || '#543210', node.outlineShape || 'Flicker', node.seed || 1);
          el.appendChild(ol);
        } else {
          img.onload = () => {
            node.natW = img.naturalWidth;
            node.natH = img.naturalHeight;
            if (!el.querySelector('.ffd-frame-outline')) {
              const ol = document.createElement('div');
              ol.className = 'ffd-frame-outline';
              ol.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
              ol.innerHTML = buildOutlineSvg(img.naturalWidth, img.naturalHeight, node.outlineThick || 3, node.outlineColor || '#543210', node.outlineShape || 'Flicker', node.seed || 1);
              el.appendChild(ol);
            }
          };
        }
      }
    } else if (node.type === 'outline') {
      const w = Math.max(4, node.w || FFD_STAGE_W);
      const h = Math.max(4, node.h || FFD_STAGE_H);
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      el.innerHTML = buildOutlineSvg(w, h, node.outlineThick || 3, node.outlineColor || '#543210', node.outlineShape || 'Flicker', node.seed || 1);
    } else if (node.type === 'balloon') {
      const w = Math.max(60, node.w || 220);
      const h = Math.max(48, node.h || 100);
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      const svgNS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('width', String(w));
      svg.setAttribute('height', String(h));
      svg.setAttribute('viewBox', `${-w / 2} ${-h / 2} ${w} ${h}`);
      svg.style.cssText = 'position:absolute;inset:0;overflow:visible;pointer-events:none;filter:drop-shadow(0 2px 5px rgba(0,0,0,0.2));';
      const rimShape = (node.rimShape || 'Fade').toLowerCase();
      const stroke = rimShape === 'none' ? 'none' : node.rimColor || '#221810';
      const strokeW = rimShape === 'vivide' ? 3 : rimShape === 'none' ? 0 : 1.8;

      const bodyD = buildBalloonPath(node.shape || 'PolyRect', w, h, node.seed || 1);
      const tailD = buildTailPath(node.tail, w, h);
      const fill = node.bodyColor || 'rgba(255,255,255,0.95)';

      // Two-pass SVG union: stroke pass behind, fill pass on top -> 100% seamless comic tail!
      if (strokeW > 0 && stroke !== 'none') {
        if (tailD) {
          const ts = document.createElementNS(svgNS, 'path');
          ts.setAttribute('d', tailD);
          ts.setAttribute('fill', stroke);
          ts.setAttribute('stroke', stroke);
          ts.setAttribute('stroke-width', String(strokeW * 2));
          ts.setAttribute('stroke-linejoin', 'round');
          svg.appendChild(ts);
        }
        const bs = document.createElementNS(svgNS, 'path');
        bs.setAttribute('d', bodyD);
        bs.setAttribute('fill', stroke);
        bs.setAttribute('stroke', stroke);
        bs.setAttribute('stroke-width', String(strokeW * 2));
        bs.setAttribute('stroke-linejoin', 'round');
        svg.appendChild(bs);
      }

      if (tailD) {
        const tf = document.createElementNS(svgNS, 'path');
        tf.setAttribute('d', tailD);
        tf.setAttribute('fill', fill);
        svg.appendChild(tf);
      }
      const bf = document.createElementNS(svgNS, 'path');
      bf.setAttribute('d', bodyD);
      bf.setAttribute('fill', fill);
      svg.appendChild(bf);
      el.appendChild(svg);

      // Rich text overlay centered inside balloon
      const textWrap = document.createElement('div');
      textWrap.className = 'ffd-balloon-text';
      const align = (node.textHAlign || 'Center').toLowerCase();
      textWrap.style.cssText = `position:absolute;inset:12px 16px;display:flex;flex-direction:column;justify-content:center;align-items:${align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center'};text-align:${align === 'left' ? 'left' : align === 'right' ? 'right' : 'center'};line-height:1.35;pointer-events:none;`;
      el.appendChild(textWrap);
      this.buildTextSpans(node, textWrap);
    } else if (node.type === 'text') {
      const textWrap = document.createElement('div');
      textWrap.className = 'ffd-text-body';
      textWrap.style.cssText = 'position:relative;white-space:nowrap;text-align:center;line-height:1.45;pointer-events:none;text-shadow:0 1px 4px rgba(0,0,0,0.28);';
      el.appendChild(textWrap);
      this.buildTextSpans(node, textWrap);
    } else if (node.type === 'node' || node.type === 'object') {
      // Container node (transparent)
    }

    this.domEls.set(node.name, el);
    const parentEl = node.parent && this.domEls.get(node.parent);
    if (parentEl && (node.parent && this.nodes[node.parent]?.type === 'window' || node.parent && this.nodes[node.parent]?.type === 'node' || node.parent && this.nodes[node.parent]?.type === 'object')) {
      parentEl.appendChild(el);
    } else {
      this.domLayer.appendChild(el);
    }
    this.syncSingleDom(node, performance.now());
  }

  private buildTextSpans(node: FfdNodeData, container: HTMLElement): void {
    container.innerHTML = '';
    const raw = node.text || '';
    const parsed = parseFfdRichText(raw, node.textBase, this.resolveAsset);
    const spans: Array<{ el: HTMLElement; chunk: ParsedTextChunk }> = [];
    let row = document.createElement('div');
    row.style.cssText = 'display:block;white-space:nowrap;';
    container.appendChild(row);
    for (const chunk of parsed.chunks) {
      if (chunk.kind === 'pause') continue;
      if (chunk.kind === 'br') {
        row = document.createElement('div');
        row.style.cssText = 'display:block;white-space:nowrap;min-height:0.6em;';
        container.appendChild(row);
        continue;
      }
      const sp = makeChunkSpan(chunk, node.typingDone ? 999999 : 0, !!node.typingDone);
      row.appendChild(sp);
      spans.push({ el: sp, chunk });
    }
    this.textCaches.set(node.name, { raw, parsed, spans });
  }

  public enter(pattern: string, timeMs = 0, effect = 'Fade', step = 'Linear'): void {
    const now = performance.now();
    for (const node of selectNodes(this.nodes, pattern)) {
      node.entered = true;
      node.visible = true;
      // Clear any previous enter/exit tween
      node.tweens = node.tweens.filter((t) => t.action !== 'enter' && t.action !== 'exit');
      if (node.type === 'balloon' || node.type === 'text') {
        node.typingStartedAt = now + (node.textEnter?.toLowerCase() === 'before' ? 0 : Math.min(250, timeMs));
        node.typingDone = false;
      }
      if (timeMs <= 0 || effect.toLowerCase() === 'instant') {
        continue;
      }
      const effLow = effect.toLowerCase();
      node.tweens.push({
        id: `tw_${this.tweenSeq++}`,
        action: 'enter',
        startTime: now,
        duration: timeMs,
        step,
        effect: effLow,
        from: {
          alpha: effLow === 'fade' ? 0 : node.alpha,
          sx: effLow === 'expand' ? 0.1 : effLow === 'tap' || effLow === 'taphard' ? 1.25 : effLow === 'tapsoft' ? 1.1 : effLow === 'bound' ? 0.72 : node.sx,
          sy: effLow === 'expand' ? 0.1 : effLow === 'tap' || effLow === 'taphard' ? 1.25 : effLow === 'tapsoft' ? 1.1 : effLow === 'bound' ? 0.72 : node.sy,
        },
        to: {
          alpha: node.alpha,
          sx: node.sx,
          sy: node.sy,
        },
      });
    }
  }

  public exit(pattern: string, timeMs = 0, effect = 'Fade', step = 'Linear'): void {
    const now = performance.now();
    for (const node of selectNodes(this.nodes, pattern)) {
      node.tweens = node.tweens.filter((t) => t.action !== 'exit');
      if (timeMs <= 0 || effect.toLowerCase() === 'instant') {
        node.entered = false;
        node.visible = false;
        continue;
      }
      node.tweens.push({
        id: `tw_${this.tweenSeq++}`,
        action: 'exit',
        startTime: now,
        duration: timeMs,
        step,
        effect: effect.toLowerCase(),
        from: { alpha: node.alpha, sx: node.sx, sy: node.sy },
        to: { alpha: 0, sx: node.sx, sy: node.sy },
      });
    }
  }

  public deleteExact(name: string): void {
    const el = this.domEls.get(name);
    if (el) el.remove();
    this.domEls.delete(name);
    this.textCaches.delete(name);
    delete this.nodes[name];
    // Also delete children
    const prefix = name + '/';
    for (const k of Object.keys(this.nodes)) {
      if (k.startsWith(prefix)) {
        const cel = this.domEls.get(k);
        if (cel) cel.remove();
        this.domEls.delete(k);
        this.textCaches.delete(k);
        delete this.nodes[k];
      }
    }
  }

  public deletePattern(pattern: string): void {
    const names = selectNodes(this.nodes, pattern).map((n) => n.name);
    for (const n of names) {
      if (this.nodes[n]) this.deleteExact(n);
    }
  }

  public rename(oldName: string, newName: string): void {
    const node = this.nodes[oldName];
    if (!node) return;
    const el = this.domEls.get(oldName);
    delete this.nodes[oldName];
    node.name = newName;
    this.nodes[newName] = node;
    if (el) {
      el.dataset.ffdName = newName;
      this.domEls.delete(oldName);
      this.domEls.set(newName, el);
    }
    const tc = this.textCaches.get(oldName);
    if (tc) {
      this.textCaches.delete(oldName);
      this.textCaches.set(newName, tc);
    }
  }

  public animate(action: string, pattern: string, args: Record<string, any>): void {
    const now = performance.now();
    const act = action.toLowerCase();
    for (const node of selectNodes(this.nodes, pattern)) {
      const timeMs = Math.max(0, Number(args.time ?? 0));
      const step = String(args.step ?? 'Linear');
      const isRel = Boolean(args.relative);

      if (act === 'setdepth') {
        node.z = Number(args.z ?? node.z);
        this.syncSingleDom(node, now);
        continue;
      }
      if (act === 'setsource') {
        node.srcX = args.x != null ? Number(args.x) : node.srcX;
        node.srcY = args.y != null ? Number(args.y) : node.srcY;
        node.srcW = args.w != null ? Number(args.w) : node.srcW;
        node.srcH = args.h != null ? Number(args.h) : node.srcH;
        continue;
      }
      if (act === 'move') {
        const tx = args.x != null ? (isRel ? node.x + Number(args.x) : resolveCoord(args.x, FFD_STAGE_W, node.x)) : node.x;
        const ty = args.y != null ? (isRel ? node.y + Number(args.y) : resolveCoord(args.y, FFD_STAGE_H, node.y)) : node.y;
        if (timeMs <= 0) {
          node.x = tx;
          node.y = ty;
        } else {
          node.tweens.push({
            id: `tw_${this.tweenSeq++}`,
            action: 'move',
            startTime: now,
            duration: timeMs,
            step,
            from: { x: node.x, y: node.y },
            to: { x: tx, y: ty },
          });
        }
      } else if (act === 'moveshake') {
        node.tweens.push({
          id: `tw_${this.tweenSeq++}`,
          action: 'shake',
          startTime: now,
          duration: Math.max(60, timeMs || 250),
          step,
          interval: Number(args.interval ?? 35),
          from: {
            x: args.x != null ? resolveCoord(args.x, FFD_STAGE_W, node.x) : node.x,
            y: args.y != null ? resolveCoord(args.y, FFD_STAGE_H, node.y) : node.y,
            w: Number(args.w_begin ?? args.h_begin ?? 4),
            h: Number(args.h_begin ?? args.w_begin ?? 4),
          },
          to: {
            w: Number(args.w_end ?? 0),
            h: Number(args.h_end ?? 0),
          },
        });
      } else if (act === 'movebspline') {
        const rawPts = Array.isArray(args.points) ? args.points : [];
        const pts: Array<{ x: number; y: number }> = [];
        for (let i = 0; i + 1 < rawPts.length; i += 2) {
          pts.push({
            x: (isRel ? node.x : 0) + Number(rawPts[i] ?? 0),
            y: (isRel ? node.y : 0) + Number(rawPts[i + 1] ?? 0),
          });
        }
        if (pts.length > 0) {
          if (timeMs <= 0) {
            node.x = pts[pts.length - 1].x;
            node.y = pts[pts.length - 1].y;
          } else {
            node.tweens.push({
              id: `tw_${this.tweenSeq++}`,
              action: 'bspline',
              startTime: now,
              duration: timeMs,
              step,
              points: pts,
              from: { x: node.x, y: node.y },
              to: { x: pts[pts.length - 1].x, y: pts[pts.length - 1].y },
            });
          }
        }
      } else if (act === 'zoom') {
        const tsx = args.sx != null ? (isRel ? node.sx * Number(args.sx) : Number(args.sx)) : node.sx;
        const tsy = args.sy != null ? (isRel ? node.sy * Number(args.sy) : Number(args.sy)) : node.sy;
        if (timeMs <= 0) {
          node.sx = tsx;
          node.sy = tsy;
        } else {
          node.tweens.push({
            id: `tw_${this.tweenSeq++}`,
            action: 'zoom',
            startTime: now,
            duration: timeMs,
            step,
            from: { sx: node.sx, sy: node.sy },
            to: { sx: tsx, sy: tsy },
          });
        }
      } else if (act === 'rotate') {
        const tang = args.angle != null ? (isRel ? node.angle + Number(args.angle) : Number(args.angle)) : node.angle;
        if (timeMs <= 0) {
          node.angle = tang;
        } else {
          node.tweens.push({
            id: `tw_${this.tweenSeq++}`,
            action: 'rotate',
            startTime: now,
            duration: timeMs,
            step,
            from: { angle: node.angle },
            to: { angle: tang },
          });
        }
      } else if (act === 'opaque') {
        const rawA = Number(args.alpha ?? 1);
        const ta = clamp(rawA > 1 ? rawA / 100 : rawA, 0, 1);
        if (timeMs <= 0) {
          node.alpha = ta;
        } else {
          node.tweens.push({
            id: `tw_${this.tweenSeq++}`,
            action: 'opaque',
            startTime: now,
            duration: timeMs,
            step,
            from: { alpha: node.alpha },
            to: { alpha: ta },
          });
        }
      } else if (act === 'transform') {
        const eff = String(args.effect ?? 'CurtainUp');
        const b = Number(args.begin ?? 0);
        const e = Number(args.end ?? 1);
        const bn = b > 1 ? b / 100 : b;
        const en = e > 1 ? e / 100 : e;
        node.transformEffect = eff;
        if (timeMs <= 0) {
          node.transformProgress = en;
        } else {
          node.tweens.push({
            id: `tw_${this.tweenSeq++}`,
            action: 'transform',
            startTime: now,
            duration: timeMs,
            step,
            effect: eff,
            from: { p: bn },
            to: { p: en },
          });
        }
      } else if (act === 'transit' || act === 'universaltransit') {
        const imgPath = args.image ? this.resolveAsset(String(args.image)) : undefined;
        if (imgPath && timeMs <= 0) {
          node.image = imgPath;
          const img = this.domEls.get(node.name)?.querySelector('img');
          if (img) img.src = imgPath;
        } else if (imgPath) {
          node.transitImage = imgPath;
          node.transitProgress = 0;
          node.tweens.push({
            id: `tw_${this.tweenSeq++}`,
            action: 'transit',
            startTime: now,
            duration: timeMs,
            step,
            from: { p: 0 },
            to: { p: 1 },
          });
        }
      }
    }
  }

  /** Fast-forward all active tweens and typing on all (or matching) nodes. */
  public settle(pattern = '*', _action = 'All'): void {
    const now = performance.now();
    for (const node of selectNodes(this.nodes, pattern)) {
      for (const tw of node.tweens) {
        this.applyTweenAt(node, tw, 1, now);
        tw.done = true;
      }
      node.tweens = [];
      if (node.type === 'balloon' || node.type === 'text') {
        node.typingDone = true;
      }
      this.syncSingleDom(node, now);
    }
  }

  public hasActiveDecor(pattern = '*', action = 'All'): boolean {
    const actLow = (action || 'All').toLowerCase();
    const now = performance.now();
    for (const node of selectNodes(this.nodes, pattern)) {
      for (const tw of node.tweens) {
        if (tw.done) continue;
        if (actLow === 'all' || tw.action === actLow) {
          if (now < tw.startTime + tw.duration) return true;
        }
      }
      if ((actLow === 'all' || actLow === 'text') && (node.type === 'balloon' || node.type === 'text') && !node.typingDone) {
        const tc = this.textCaches.get(node.name);
        if (tc && node.typingStartedAt != null && now - node.typingStartedAt < tc.parsed.totalDurationMs) {
          return true;
        }
      }
    }
    return false;
  }

  private applyTweenAt(node: FfdNodeData, tw: FfdTween, rawT: number, now: number): { alphaMul?: number; sxMul?: number; syMul?: number; dx?: number; dy?: number } {
    const e = evalEasing(rawT, tw.step);
    const out: { alphaMul?: number; sxMul?: number; syMul?: number; dx?: number; dy?: number } = {};

    if (tw.action === 'enter') {
      const eff = tw.effect || 'fade';
      if (eff === 'fade') {
        out.alphaMul = e;
      } else if (eff === 'expand' || eff === 'tap' || eff === 'taphard' || eff === 'tapsoft' || eff === 'bound') {
        const f = tw.from.sx / Math.max(0.01, tw.to.sx);
        const s = eff === 'bound'
          ? 0.72 + evalEasing(rawT, 'Dec3') * 0.28 + Math.sin(rawT * Math.PI * 2) * (1 - rawT) * 0.14
          : f + (1 - f) * e;
        out.sxMul = s;
        out.syMul = s;
        out.alphaMul = clamp(rawT * 3, 0, 1);
      } else if (eff === 'shock' || eff === 'shockhard') {
        const amp = (eff === 'shockhard' ? 14 : 8) * (1 - rawT);
        out.dx = Math.sin(now * 0.08) * amp;
        out.dy = Math.cos(now * 0.11) * amp;
      }
    } else if (tw.action === 'exit') {
      if (rawT >= 1) {
        node.entered = false;
        node.visible = false;
      } else {
        out.alphaMul = 1 - e;
      }
    } else if (tw.action === 'move') {
      node.x = tw.from.x + (tw.to.x - tw.from.x) * e;
      node.y = tw.from.y + (tw.to.y - tw.from.y) * e;
    } else if (tw.action === 'shake') {
      if (rawT >= 1) {
        node.x = tw.from.x;
        node.y = tw.from.y;
      } else {
        const ampX = tw.from.w + (tw.to.w - tw.from.w) * rawT;
        const ampY = tw.from.h + (tw.to.h - tw.from.h) * rawT;
        out.dx = Math.sin(now * 0.09) * ampX;
        out.dy = Math.cos(now * 0.12) * ampY;
      }
    } else if (tw.action === 'bspline' && tw.points) {
      const pt = evalBSplinePoint(tw.points, e);
      node.x = pt.x;
      node.y = pt.y;
    } else if (tw.action === 'zoom') {
      node.sx = tw.from.sx + (tw.to.sx - tw.from.sx) * e;
      node.sy = tw.from.sy + (tw.to.sy - tw.from.sy) * e;
    } else if (tw.action === 'rotate') {
      node.angle = tw.from.angle + (tw.to.angle - tw.from.angle) * e;
    } else if (tw.action === 'opaque') {
      node.alpha = tw.from.alpha + (tw.to.alpha - tw.from.alpha) * e;
    } else if (tw.action === 'transform') {
      node.transformEffect = tw.effect;
      node.transformProgress = tw.from.p + (tw.to.p - tw.from.p) * e;
    } else if (tw.action === 'transit') {
      if (rawT >= 1 && node.transitImage) {
        node.image = node.transitImage;
        node.transitImage = undefined;
        node.transitProgress = undefined;
        const img = this.domEls.get(node.name)?.querySelector('img');
        if (img) img.src = node.image;
      } else {
        node.transitProgress = e;
      }
    }
    return out;
  }

  private syncSingleDom(node: FfdNodeData, now: number): void {
    const el = this.domEls.get(node.name);
    if (!el) return;

    if (!node.entered || !node.visible) {
      el.style.display = 'none';
      return;
    }
    el.style.display = 'block';
    el.style.zIndex = String(Math.round(node.z) + 1000);

    let alphaMul = 1;
    let sxMul = 1;
    let syMul = 1;
    let dx = 0;
    let dy = 0;

    if (node.tweens.length > 0) {
      const kept: FfdTween[] = [];
      for (const tw of node.tweens) {
        const rawT = clamp((now - tw.startTime) / Math.max(1, tw.duration), 0, 1);
        const mod = this.applyTweenAt(node, tw, rawT, now);
        if (mod.alphaMul != null) alphaMul *= mod.alphaMul;
        if (mod.sxMul != null) sxMul *= mod.sxMul;
        if (mod.syMul != null) syMul *= mod.syMul;
        if (mod.dx != null) dx += mod.dx;
        if (mod.dy != null) dy += mod.dy;
        if (rawT < 1) {
          kept.push(tw);
        }
      }
      node.tweens = kept;
    }

    if (!node.entered || !node.visible) {
      el.style.display = 'none';
      return;
    }

    const imgEl = el.querySelector('img');
    const effW = node.w || imgEl?.naturalWidth || node.natW || el.offsetWidth || 0;
    const effH = node.h || imgEl?.naturalHeight || node.natH || el.offsetHeight || 0;
    const parentNode = node.parent ? this.nodes[node.parent] : undefined;
    const refW = parentNode && (parentNode.type === 'window' || parentNode.type === 'node' || parentNode.type === 'object') && parentNode.w > 0 ? parentNode.w : FFD_STAGE_W;
    const refH = parentNode && (parentNode.type === 'window' || parentNode.type === 'node' || parentNode.type === 'object') && parentNode.h > 0 ? parentNode.h : FFD_STAGE_H;

    let ox = resolveOrigin(node.ox, effW, 'x');
    let oy = resolveOrigin(node.oy, effH, 'y');
    let tx = node.x + dx;
    let ty = node.y + dy;

    if (!node.oxExplicit && node.xRaw) {
      const xr = node.xRaw.trim().toLowerCase();
      if (xr === 'center') {
        tx = refW / 2 + dx;
        ox = effW / 2;
      } else if (xr === 'right') {
        tx = refW + dx;
        ox = effW;
      }
    }
    if (!node.oyExplicit && node.yRaw) {
      const yr = node.yRaw.trim().toLowerCase();
      if (yr === 'middle') {
        ty = refH / 2 + dy;
        oy = effH / 2;
      } else if (yr === 'bottom') {
        ty = refH + dy;
        oy = effH;
      }
    }

    el.style.opacity = clamp(node.alpha * alphaMul, 0, 1).toFixed(3);
    const sx = node.sx * sxMul;
    const sy = node.sy * syMul;
    const isCenterText = node.type === 'text' && !node.oxExplicit && node.xRaw?.trim().toLowerCase() === 'center';
    const isMiddleText = node.type === 'text' && !node.oyExplicit && node.yRaw?.trim().toLowerCase() === 'middle';

    if (isCenterText || isMiddleText) {
      el.style.left = isCenterText ? `${(refW / 2 + dx).toFixed(1)}px` : '0px';
      el.style.top = isMiddleText ? `${(refH / 2 + dy).toFixed(1)}px` : '0px';
      const pctX = isCenterText ? '-50%' : `${(-ox).toFixed(1)}px`;
      const pctY = isMiddleText ? '-50%' : `${(-oy).toFixed(1)}px`;
      el.style.transform = `translate(${pctX}, ${pctY}) rotate(${node.angle.toFixed(2)}deg) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
    } else {
      el.style.left = '0px';
      el.style.top = '0px';
      el.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) rotate(${node.angle.toFixed(2)}deg) scale(${sx.toFixed(4)}, ${sy.toFixed(4)}) translate(${(-ox).toFixed(1)}px, ${(-oy).toFixed(1)}px)`;
    }

    if (node.transformEffect) {
      el.style.clipPath = computeClipPath(node.transformEffect, node.transformProgress ?? 0);
      if (node.transformEffect.toLowerCase() === 'shakevline' && (node.transformProgress ?? 0) > 0.01) {
        const jx = Math.sin(now * 0.07) * 8 * (node.transformProgress ?? 0);
        el.style.transform += ` translateX(${jx.toFixed(1)}px)`;
      }
    } else if (el.style.clipPath) {
      el.style.clipPath = 'none';
    }

    // Update rich-text typing reveal
    if (node.type === 'balloon' || node.type === 'text') {
      const tc = this.textCaches.get(node.name);
      if (tc && !node.typingDone) {
        const elapsed = node.typingStartedAt != null ? now - node.typingStartedAt : 0;
        let allDone = true;
        for (const item of tc.spans) {
          const ch = item.chunk;
          if (elapsed >= ch.delayMs) {
            const age = elapsed - ch.delayMs;
            const p = clamp(age / Math.max(1, ch.speedMs), 0, 1);
            item.el.style.visibility = 'visible';
            const style = (ch.style || 'Normal').toLowerCase();
            if (style === 'fade') {
              item.el.style.opacity = p.toFixed(3);
              if (p < 1) allDone = false;
            } else if (style === 'jump') {
              const bounce = Math.sin(p * Math.PI) * (1 - p) * 10;
              item.el.style.opacity = clamp(p * 3, 0, 1).toFixed(3);
              item.el.style.transform = `translateY(${-bounce.toFixed(1)}px)`;
              if (p < 1) allDone = false;
            } else if (style === 'bang') {
              const sc = 1 + (1 - evalEasing(p, 'Dec3')) * 0.65;
              item.el.style.opacity = clamp(p * 4, 0, 1).toFixed(3);
              item.el.style.transform = `scale(${sc.toFixed(3)})`;
              if (p < 1) allDone = false;
            } else if (style === 'spit') {
              const sc = 0.35 + evalEasing(p, 'Dec3') * 0.65;
              item.el.style.opacity = clamp(p * 4, 0, 1).toFixed(3);
              item.el.style.transform = `scale(${sc.toFixed(3)})`;
              if (p < 1) allDone = false;
            } else if (style === 'wave') {
              const dy = Math.sin(age * 0.015 + ch.delayMs * 0.05) * 2.5;
              item.el.style.opacity = clamp(p * 3, 0, 1).toFixed(3);
              item.el.style.transform = `translateY(${dy.toFixed(1)}px)`;
              allDone = false;
            } else if (style === 'spring') {
              const sc = 1 + Math.sin(p * Math.PI * 2.5) * (1 - p) * 0.45;
              item.el.style.opacity = clamp(p * 4, 0, 1).toFixed(3);
              item.el.style.transform = `scale(${sc.toFixed(3)})`;
              if (p < 1) allDone = false;
            } else {
              item.el.style.opacity = '1';
            }
          } else {
            item.el.style.visibility = 'hidden';
            item.el.style.opacity = '0';
            allDone = false;
          }
        }
        if (allDone && elapsed > tc.parsed.totalDurationMs) {
          node.typingDone = true;
        }
      } else if (tc && node.typingDone) {
        for (const item of tc.spans) {
          if (item.el.style.visibility !== 'visible') {
            item.el.style.visibility = 'visible';
            item.el.style.opacity = '1';
            item.el.style.transform = 'none';
          }
        }
      }
    }
  }

  public tick(now: number): void {
    const allNodes = Object.values(this.nodes);
    for (const node of allNodes) {
      this.syncSingleDom(node, now);
    }
    this.effectsCanvas.render(allNodes, now);
  }

  public serialize(): FfdNodeData[] {
    return Object.values(this.nodes).map((n) => ({
      ...n,
      tweens: [],
      typingDone: n.type === 'balloon' || n.type === 'text' ? true : n.typingDone,
    }));
  }

  public restore(saved: FfdNodeData[]): void {
    this.clearAll();
    if (!Array.isArray(saved)) return;
    // Restore parents before children
    const sorted = [...saved].sort((a, b) => a.name.split('/').length - b.name.split('/').length);
    for (const s of sorted) {
      this.nodes[s.name] = { ...s, tweens: [] };
      this.mountDomNode(this.nodes[s.name]);
    }
    this.tick(performance.now());
  }

  public getMatchingNames(pattern: string): string[] {
    return Object.keys(this.nodes).filter((k) => matchWildcard(pattern, k));
  }
}
