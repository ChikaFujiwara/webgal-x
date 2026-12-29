/**
 * Lightweight deterministic coroutine runtime for Littlewitch FFD System 5.010 classes.
 * Executes constructors, OnEnter(), and Request(order=@Method()) methods defined in
 * ./game/ffd_classes.json with child paths automatically scoped to `${objName}/`.
 */

import { FfdAudioMixer } from './audioMixer';
import { FfdSceneGraph } from './sceneGraph';
import { FfdNodeType } from './types';

export interface FfdClassDef {
  name: string;
  fields: Array<{ name: string; type?: string; init?: any }>;
  methods: Array<{
    kind: string;
    name: string;
    params: Array<{ type: string; name: string; default?: any }>;
    body: any[];
  }>;
}

interface ActorInstance {
  name: string;
  classKey: string;
  className: string;
  def: FfdClassDef;
  vars: Record<string, any>;
  abort: AbortController;
  entered: boolean;
}

const CREATE_TYPE_MAP: Record<string, FfdNodeType> = {
  CreateNode: 'node',
  CreateWindow: 'window',
  CreateOutline: 'outline',
  CreateFrame: 'frame',
  CreateImage: 'image',
  CreateColor: 'color',
  CreateBalloon: 'balloon',
  CreateText: 'text',
  CreateEffect: 'effect',
  CreateAnimation: 'animation',
  CreateMask: 'mask',
};

const ANIMATE_CMDS = new Set([
  'Move',
  'MoveShake',
  'MoveBSpline',
  'Zoom',
  'Rotate',
  'Opaque',
  'Transform',
  'Transit',
  'UniversalTransit',
  'SetDepth',
  'SetSource',
]);

export class FfdActorRuntime {
  private classes: Record<string, FfdClassDef> = {};
  private loaded = false;
  private actors = new Map<string, ActorInstance>();
  private graph: FfdSceneGraph;
  private audio: FfdAudioMixer;
  private resolveAsset: (raw: string) => string;
  private classesMapUrl: string;
  private baseDefaults: Record<string, Record<string, any>> = {};

  constructor(
    graph: FfdSceneGraph,
    audio: FfdAudioMixer,
    resolveAsset: (raw: string) => string,
    classesMapUrl = './game/ffd_classes.json',
  ) {
    this.graph = graph;
    this.audio = audio;
    this.resolveAsset = resolveAsset;
    this.classesMapUrl = classesMapUrl;
  }

  public async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const res = await fetch(this.classesMapUrl);
      if (res.ok) {
        const data = await res.json();
        this.classes = data.classes || {};
        this.baseDefaults = data.baseInstructions || {};
      }
    } catch {}
  }

  private resolveClass(className: string, sceneId?: string): { key: string; def: FfdClassDef } | null {
    if (sceneId && this.classes[`${sceneId}:${className}`]) {
      return { key: `${sceneId}:${className}`, def: this.classes[`${sceneId}:${className}`] };
    }
    if (this.classes[className]) {
      return { key: className, def: this.classes[className] };
    }
    return null;
  }

  private evalExpr(expr: any, vars: Record<string, any>): any {
    if (expr == null || typeof expr === 'number' || typeof expr === 'boolean' || typeof expr === 'string') {
      return expr;
    }
    if (typeof expr !== 'object') return expr;
    if ('pct' in expr) return expr.pct;
    if ('ident' in expr) return expr.ident;
    if ('var' in expr) {
      const k = String(expr.var).replace(/^\$/, '');
      return vars[k] ?? vars['$' + k] ?? 0;
    }
    if ('array' in expr && Array.isArray(expr.array)) {
      return expr.array.map((x: any) => this.evalExpr(x, vars));
    }
    if ('ctor' in expr) {
      return { _ctor: expr.ctor, _args: this.evalArgs(expr.args, vars) };
    }
    if ('call' in expr) {
      const fn = String(expr.call);
      const pos = Array.isArray(expr.args?._pos)
        ? expr.args._pos.map((x: any) => this.evalExpr(x, vars))
        : [];
      const fl = fn.toLowerCase();
      if (fl === 'rgba' && pos.length >= 4) {
        const a = Number(pos[3]);
        return `rgba(${Number(pos[0])},${Number(pos[1])},${Number(pos[2])},${a > 1 ? (a / 255).toFixed(3) : a})`;
      }
      if (fl === 'rgb' && pos.length >= 3) {
        return `rgb(${Number(pos[0])},${Number(pos[1])},${Number(pos[2])})`;
      }
      if (fl === 'percent' && pos.length >= 1) return Number(pos[0]) * 100;
      if (fl === 'float' && pos.length >= 1) return parseFloat(String(pos[0])) || 0;
      if (fl === 'int' && pos.length >= 1) return parseInt(String(pos[0]), 10) || 0;
      if (fl === 'string' && pos.length >= 1) return String(pos[0]);
      if (fl === 'bool' && pos.length >= 1) return Boolean(pos[0]);
      if (fl === 'random' && pos.length >= 1) return Math.floor(Math.random() * Math.max(1, Number(pos[0])));
      if (fl === 'sin' && pos.length >= 1) return Math.sin(Number(pos[0]));
      if (fl === 'cos' && pos.length >= 1) return Math.cos(Number(pos[0]));
      if (fl === 'mod' && pos.length >= 2) return Number(pos[0]) % Math.max(1, Number(pos[1]));
      if (fl === 'isfirst running' || fl === 'isfirstrunning') return false;
      return 0;
    }
    if ('op' in expr) {
      const op = String(expr.op);
      if ('v' in expr) {
        const v = this.evalExpr(expr.v, vars);
        if (op === '-') return -Number(v);
        if (op === '+') return +Number(v);
        if (op === '!') return !v;
        return v;
      }
      const l = this.evalExpr(expr.l, vars);
      const r = this.evalExpr(expr.r, vars);
      switch (op) {
        case '+':
          return typeof l === 'string' || typeof r === 'string' ? `${l}${r}` : Number(l) + Number(r);
        case '-':
          return Number(l) - Number(r);
        case '*':
          return Number(l) * Number(r);
        case '/':
          return Number(r) !== 0 ? Number(l) / Number(r) : 0;
        case '==':
          return l == r;
        case '!=':
          return l != r;
        case '<':
          return Number(l) < Number(r);
        case '<=':
          return Number(l) <= Number(r);
        case '>':
          return Number(l) > Number(r);
        case '>=':
          return Number(l) >= Number(r);
        case '&&':
        case 'and':
          return Boolean(l) && Boolean(r);
        case '||':
        case 'or':
          return Boolean(l) || Boolean(r);
      }
    }
    return 0;
  }

  private evalArgs(rawArgs: Record<string, any> | undefined, vars: Record<string, any>): Record<string, any> {
    const out: Record<string, any> = {};
    if (!rawArgs) return out;
    for (const [k, v] of Object.entries(rawArgs)) {
      if (k === '_pos') continue;
      out[k] = this.evalExpr(v, vars);
    }
    return out;
  }

  private scopePath(actorName: string, target: string): string {
    if (!target) return actorName;
    if (target.startsWith('/')) return target.slice(1);
    return `${actorName}/${target}`;
  }

  private sleep(ms: number, signal: AbortSignal): Promise<void> {
    if (ms <= 0 || signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const id = window.setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, Math.min(ms, 4000));
      const onAbort = () => {
        window.clearTimeout(id);
        resolve();
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  private async runStmts(actor: ActorInstance, stmts: any[], signal: AbortSignal, depth = 0): Promise<void> {
    if (!stmts || depth > 12) return;
    for (const st of stmts) {
      if (signal.aborted || !st) return;
      const k = st.kind;
      if (k === 'block' || k === 'ready' || k === 'unpass' || k === 'pass') {
        await this.runStmts(actor, st.body || [], signal, depth + 1);
        if (k === 'ready') {
          const rargs = this.evalArgs(st.args, actor.vars);
          const t = Number(rargs.time ?? 0);
          if (t > 0) await this.sleep(t, signal);
        }
      } else if (k === 'wait' || k === 'fwait') {
        const ms = Number(this.evalExpr(st.time, actor.vars) ?? 0);
        await this.sleep(Math.max(16, ms), signal);
      } else if (k === 'operate') {
        const vn = String(st.target || '').replace(/^\$/, '');
        const rhs = this.evalExpr(st.value, actor.vars);
        const op = String(st.op || '=');
        if (op === '=') actor.vars[vn] = rhs;
        else if (op === '+=') actor.vars[vn] = Number(actor.vars[vn] ?? 0) + Number(rhs);
        else if (op === '-=') actor.vars[vn] = Number(actor.vars[vn] ?? 0) - Number(rhs);
        else if (op === '*=') actor.vars[vn] = Number(actor.vars[vn] ?? 0) * Number(rhs);
        else if (op === '/=') actor.vars[vn] = Number(rhs) !== 0 ? Number(actor.vars[vn] ?? 0) / Number(rhs) : 0;
      } else if (k === 'var') {
        const vn = String(st.name || '').replace(/^\$/, '');
        actor.vars[vn] = st.init != null ? this.evalExpr(st.init, actor.vars) : 0;
      } else if (k === 'if') {
        const cond = this.evalExpr(st.cond, actor.vars);
        if (cond) {
          await this.runStmts(actor, st.then || [], signal, depth + 1);
        } else {
          await this.runStmts(actor, st.else || [], signal, depth + 1);
        }
      } else if (k === 'while') {
        let guard = 0;
        while (!signal.aborted && this.evalExpr(st.cond, actor.vars) && guard < 2000) {
          guard++;
          await this.runStmts(actor, st.body || [], signal, depth + 1);
          // Yield to frame clock to prevent busy-spinning loops
          await this.sleep(16, signal);
        }
      } else if (k === 'switch') {
        const val = this.evalExpr(st.expr, actor.vars);
        let matched = false;
        for (const c of st.cases || []) {
          if (c.default && !matched) {
            await this.runStmts(actor, c.body || [], signal, depth + 1);
            break;
          }
          if (!c.default && this.evalExpr(c.value, actor.vars) == val) {
            matched = true;
            await this.runStmts(actor, c.body || [], signal, depth + 1);
            break;
          }
        }
      } else if (k === 'call_local') {
        const m = actor.def.methods.find((mm) => mm.name === st.name);
        if (m) {
          const cargs = this.evalArgs(st.args, actor.vars);
          this.bindMethodParams(actor, m, cargs);
          // Spawn local helper coroutine (don't block caller if it has an infinite loop)
          const hasLoop = JSON.stringify(m.body || []).includes('"while"');
          if (hasLoop) {
            this.runStmts(actor, m.body || [], signal, depth + 1).catch(() => {});
          } else {
            await this.runStmts(actor, m.body || [], signal, depth + 1);
          }
        }
      } else if (k === 'return' || k === 'break' || k === 'stop') {
        return;
      } else if (k === 'cmd') {
        await this.execActorCmd(actor, String(st.name || ''), st.args || {}, signal);
      }
    }
  }

  private bindMethodParams(
    actor: ActorInstance,
    method: FfdClassDef['methods'][number],
    callArgs: Record<string, any>,
  ): void {
    for (const p of method.params || []) {
      const pn = p.name.replace(/^\$/, '');
      if (pn in callArgs) {
        actor.vars[pn] = callArgs[pn];
      } else if (p.default != null) {
        actor.vars[pn] = this.evalExpr(p.default, actor.vars);
      }
    }
  }

  private async execActorCmd(
    actor: ActorInstance,
    cmd: string,
    rawArgs: Record<string, any>,
    signal: AbortSignal,
  ): Promise<void> {
    const args = this.evalArgs(rawArgs, actor.vars);
    const ntype = CREATE_TYPE_MAP[cmd];
    if (ntype) {
      const defaults = this.baseDefaults[cmd] || {};
      const merged = { ...defaults, ...args };
      const rawName = String(merged.name ?? `${ntype}`);
      const fullName = this.scopePath(actor.name, rawName);
      if (ntype === 'effect' && merged.effect?._ctor) {
        merged.effectArgs = merged.effect._args;
        merged.effect = merged.effect._ctor;
      }
      this.graph.createNode(ntype, fullName, merged);
      return;
    }
    if (cmd === 'Enter') {
      const to = this.scopePath(actor.name, String(args.to ?? '*'));
      this.graph.enter(to, Number(args.time ?? 0), String(args.effect ?? 'Fade'), String(args.step ?? 'Linear'));
      return;
    }
    if (cmd === 'Exit') {
      const to = this.scopePath(actor.name, String(args.to ?? '*'));
      this.graph.exit(to, Number(args.time ?? 0), String(args.effect ?? 'Fade'), String(args.step ?? 'Linear'));
      return;
    }
    if (cmd === 'Delete') {
      const to = this.scopePath(actor.name, String(args.to ?? ''));
      this.graph.deletePattern(to);
      return;
    }
    if (cmd === 'WaitDecor') {
      const to = this.scopePath(actor.name, String(args.to ?? '*'));
      let guard = 0;
      while (!signal.aborted && this.graph.hasActiveDecor(to, String(args.action ?? 'All')) && guard < 120) {
        guard++;
        await this.sleep(32, signal);
      }
      return;
    }
    if (ANIMATE_CMDS.has(cmd)) {
      const to = this.scopePath(actor.name, String(args.to ?? '*'));
      this.graph.animate(cmd, to, args);
      return;
    }
    if (cmd === 'SoundLoad') {
      const url = this.resolveAsset(String(args.sound ?? ''));
      this.audio.load(String(args.channel ?? 'SE0'), url, String(args.overlap ?? 'Auto'));
      return;
    }
    if (cmd === 'SoundPlay' || cmd === 'SoundSyncPlay') {
      const vol = args.volume != null ? (Number(args.volume) > 1 ? Number(args.volume) / 100 : Number(args.volume)) : undefined;
      this.audio.play(String(args.to ?? '*'), {
        volume: vol,
        flow: args.flow ? String(args.flow) : undefined,
      });
    }
  }

  public create(
    name: string,
    className: string,
    classArgs: Record<string, any>,
    sceneId?: string,
  ): void {
    this.destroy(name);
    const resolved = this.resolveClass(className, sceneId);
    if (!resolved) return;

    const vars: Record<string, any> = {};
    for (const f of resolved.def.fields || []) {
      const fn = f.name.replace(/^\$/, '');
      vars[fn] = f.init != null ? this.evalExpr(f.init, vars) : 0;
    }
    const actor: ActorInstance = {
      name,
      classKey: resolved.key,
      className,
      def: resolved.def,
      vars,
      abort: new AbortController(),
      entered: false,
    };
    this.actors.set(name, actor);
    const ctor = resolved.def.methods.find((m) => m.name === className);
    if (ctor) {
      this.bindMethodParams(actor, ctor, classArgs || {});
      // Run constructor synchronously up to first await so children exist immediately for Enter
      this.runStmts(actor, ctor.body || [], actor.abort.signal).catch(() => {});
    }
  }

  public onEnter(pattern: string): void {
    for (const actor of this.actors.values()) {
      if (pattern !== '*' && actor.name.toLowerCase() !== pattern.toLowerCase() && !actor.name.toLowerCase().startsWith(pattern.replace(/\*$/, '').toLowerCase())) {
        continue;
      }
      if (actor.entered) continue;
      actor.entered = true;
      const m = actor.def.methods.find((mm) => mm.name === 'OnEnter');
      if (m) {
        this.runStmts(actor, m.body || [], actor.abort.signal).catch(() => {});
      }
    }
  }

  public request(pattern: string, order: string, args: Record<string, any>): void {
    for (const actor of this.actors.values()) {
      if (pattern !== '*' && actor.name.toLowerCase() !== pattern.toLowerCase()) continue;
      const m = actor.def.methods.find((mm) => mm.name.toLowerCase() === order.toLowerCase());
      if (m) {
        this.bindMethodParams(actor, m, args || {});
        this.runStmts(actor, m.body || [], actor.abort.signal).catch(() => {});
      }
    }
  }

  public destroy(name: string): void {
    const actor = this.actors.get(name);
    if (actor) {
      actor.abort.abort();
      this.actors.delete(name);
    }
  }

  public destroyPattern(pattern: string): void {
    const low = pattern.replace(/\\/g, '/').toLowerCase();
    for (const name of Array.from(this.actors.keys())) {
      if (low === '*' || name.toLowerCase() === low || (low.endsWith('*') && name.toLowerCase().startsWith(low.slice(0, -1)))) {
        this.destroy(name);
      }
    }
  }

  public clearAll(): void {
    for (const actor of this.actors.values()) {
      actor.abort.abort();
    }
    this.actors.clear();
  }
}
