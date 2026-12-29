/**
 * 5-layer variable scope lookup & evaluation context builder:
 * 1. `const` (folded at build time into IR, zero runtime cost)
 * 2. `local` (`sceneData.currentLocals`, per-frame)
 * 3. `temp` (VM non-persistent `tempVars`, NOT written to Backlog or SaveData)
 * 4. `stage` (`calculationStageState.GameVar`)
 * 5. `global` (`userData.globalGameVar`) + `pluginSlice` (read-only lookup fallback)
 */
import random from 'lodash/random';
import get from 'lodash/get';
import type { IEvalContext, IStageQueryContext } from '@webgal/compiler/ir';
import type { PluginHost } from '@/Core/plugin/pluginHost';

const FORBIDDEN_PROPS = new Set(['__proto__', 'constructor', 'prototype']);
const hasOwn = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);

export interface IScopeBackingStore {
  getLocals(): Record<string, unknown>;
  getTempVars(): Record<string, unknown>;
  getStageVars(): Record<string, unknown>;
  getGlobalVars(): Record<string, unknown>;
  getFullStage(): unknown;
  getUserData(): unknown;
  getStageQuery(): IStageQueryContext;
  getPluginHost(): PluginHost;
}

export function createBuiltinExprFunctions(
  resolveVar: (name: string) => unknown,
): Record<string, (...args: any[]) => unknown> {
  return {
    random: (...args: any[]) => (args.length ? random(...(args as Parameters<typeof random>)) : Math.random()),
    floor: (x: any) => Math.floor(Number(x)),
    ceil: (x: any) => Math.ceil(Number(x)),
    round: (x: any) => Math.round(Number(x)),
    abs: (x: any) => Math.abs(Number(x)),
    min: (...args: any[]) => Math.min(...args.map(Number)),
    max: (...args: any[]) => Math.max(...args.map(Number)),
    pow: (a: any, b: any) => Math.pow(Number(a), Number(b)),
    sqrt: (x: any) => Math.sqrt(Number(x)),
    clamp: (v: any, lo: any, hi: any) => Math.max(Number(lo), Math.min(Number(hi), Number(v))),
    int: (x: any) => Number(x),
    num: (x: any) => Number(x),
    str: (x: any) => (x === null || x === undefined ? '' : String(x)),
    bool: (x: any) => Boolean(x),
    len: (v: any) => {
      if (typeof v === 'string' || Array.isArray(v)) return v.length;
      if (v && typeof v === 'object') return Object.keys(v).length;
      return 0;
    },
    includes: (c: any, x: any) =>
      typeof c === 'string' ? c.includes(String(x ?? '')) : Array.isArray(c) ? c.includes(x) : false,
    contains: (c: any, x: any) =>
      typeof c === 'string' ? c.includes(String(x ?? '')) : Array.isArray(c) ? c.includes(x) : false,
    startsWith: (s: any, p: any) => String(s ?? '').startsWith(String(p ?? '')),
    endsWith: (s: any, p: any) => String(s ?? '').endsWith(String(p ?? '')),
    substr: (s: any, start: any, len?: any) => {
      const str = String(s ?? '');
      const st = Number(start ?? 0);
      return len !== undefined ? str.slice(st, st + Number(len)) : str.slice(st);
    },
    slice: (t: any, s?: any, e?: any) =>
      typeof t === 'string' || Array.isArray(t)
        ? t.slice(s !== undefined ? Number(s) : undefined, e !== undefined ? Number(e) : undefined)
        : '',
    trim: (s: any) => String(s ?? '').trim(),
    lower: (s: any) => String(s ?? '').toLowerCase(),
    upper: (s: any) => String(s ?? '').toUpperCase(),
    defined: (k: any) => resolveVar(String(k ?? '')) !== undefined,
    hasVar: (k: any) => resolveVar(String(k ?? '')) !== undefined,
  };
}

export function resolveScopedVar(store: IScopeBackingStore, key: string): unknown {
  const locals = store.getLocals();
  if (hasOwn(locals, key)) return locals[key];

  const tempVars = store.getTempVars();
  if (hasOwn(tempVars, key)) return tempVars[key];

  const stageVars = store.getStageVars();
  if (hasOwn(stageVars, key)) return stageVars[key];

  const globalVars = store.getGlobalVars();
  if (hasOwn(globalVars, key)) return globalVars[key];

  // Plugin state slice lookup (e.g. `affinity.alice` or `affinity`)
  const pluginHost = store.getPluginHost();
  const dotIdx = key.indexOf('.');
  if (dotIdx > 0) {
    const sliceKey = key.slice(0, dotIdx);
    const subPath = key.slice(dotIdx + 1);
    const sliceVal = pluginHost.getSliceState(sliceKey);
    if (sliceVal !== undefined) {
      return safeGetPath(sliceVal, subPath);
    }
  } else {
    const sliceVal = pluginHost.getSliceState(key);
    if (sliceVal !== undefined) return sliceVal;
  }

  // `$stage.*` and `$userData.*` engine introspection
  if (key.startsWith('$')) {
    const merged = {
      stage: store.getFullStage(),
      userData: store.getUserData(),
    };
    return get(merged, key.slice(1), undefined);
  }

  return undefined;
}

function safeGetPath(root: unknown, dottedPath: string): unknown {
  let curr: any = root;
  for (const part of dottedPath.split('.')) {
    if (FORBIDDEN_PROPS.has(part) || curr === null || curr === undefined) return undefined;
    curr = curr[part];
  }
  return curr;
}

export function safePropAccess(obj: unknown, key: unknown): unknown {
  if (obj === null || obj === undefined) return undefined;
  const k = String(key);
  if (FORBIDDEN_PROPS.has(k)) return undefined;
  return (obj as Record<string, unknown>)[k];
}

export function createEvalContext(store: IScopeBackingStore): IEvalContext {
  const getVar = (name: string) => resolveScopedVar(store, name);
  const builtins = createBuiltinExprFunctions(getVar);

  return {
    get: getVar,
    str(name: string): string {
      const val = getVar(name);
      if (val === null || val === undefined) {
        return `{${name}}`;
      }
      return String(val);
    },
    prop: safePropAccess,
    get stage(): IStageQueryContext {
      return store.getStageQuery();
    },
    get fn(): Record<string, (...args: any[]) => unknown> {
      const pluginFns = store.getPluginHost().getExprFunctions();
      return Object.keys(pluginFns).length === 0 ? builtins : { ...builtins, ...pluginFns };
    },
  };
}
