/**
 * Static plugin host for WebGAL microkernel.
 * Manages:
 * - Custom commands (including `blockingInput: true` overlay UI commands)
 * - Expression pure functions (injected into `IEvalContext.fn`)
 * - Serializable `stateSlice` stores (auto-persisted in saves & Backlog)
 * - Optional runtime script parser provider (`@webgal/plugin-runtime-parser`)
 * - Lifecycle hooks (`setup`, `onBeforeForward`, `onStageCommit`, `dispose`)
 */
import type { VarScope } from '@webgal/compiler/ir';
import type {
  IPluginCommandRuntime,
  IPluginRuntimeContext,
  IRuntimeSceneParserProvider,
  WebGALPlugin,
} from '@webgal/compiler/plugin';
import { logger } from '@/Core/util/logger';

interface IRegisteredPlugin {
  plugin: WebGALPlugin<any>;
  stateKey?: string;
}

export class PluginHost {
  private plugins: IRegisteredPlugin[] = [];
  private commands = new Map<string, IPluginCommandRuntime>();
  private exprFunctions: Record<string, (...args: any[]) => unknown> = {};
  private sliceStates = new Map<string, unknown>();
  private sliceDefs = new Map<string, NonNullable<WebGALPlugin<any>['stateSlice']>>();
  private uiSlots = new Map<string, Array<{ id: string; renderer: unknown }>>();
  private uiSlotListeners = new Set<() => void>();
  private runtimeParserProvider: IRuntimeSceneParserProvider | null = null;
  private isSetup = false;

  private varAccessors: {
    getVar: (name: string) => unknown;
    setVar: (name: string, value: unknown, scope?: VarScope) => void;
  } = {
    getVar: () => undefined,
    setVar: () => {},
  };

  public bindVarAccessors(
    getVar: (name: string) => unknown,
    setVar: (name: string, value: unknown, scope?: VarScope) => void,
  ): void {
    this.varAccessors = { getVar, setVar };
  }

  public register(plugin: WebGALPlugin<any>): void {
    const existingIdx = this.plugins.findIndex((p) => p.plugin.name === plugin.name);
    if (existingIdx >= 0) {
      logger.warn(`Plugin '${plugin.name}' is already registered; replacing previous instance`);
      this.removeUISlotsById(plugin.name);
      this.plugins[existingIdx].plugin.dispose?.();
      this.plugins.splice(existingIdx, 1);
    }

    let stateKey: string | undefined;
    if (plugin.stateSlice) {
      stateKey = plugin.stateSlice.key;
      this.sliceDefs.set(stateKey, plugin.stateSlice);
      this.sliceStates.set(stateKey, plugin.stateSlice.initialState());
    }

    if (plugin.commands) {
      for (const [cmdName, cmdRuntime] of Object.entries(plugin.commands)) {
        this.commands.set(cmdName, cmdRuntime);
      }
    }

    if (plugin.exprFunctions) {
      Object.assign(this.exprFunctions, plugin.exprFunctions);
    }

    if (plugin.uiSlots) {
      for (const [slotName, renderer] of Object.entries(plugin.uiSlots)) {
        this.registerUISlot(slotName, plugin.name, renderer);
      }
    }

    this.plugins.push({ plugin, stateKey });

    if (this.isSetup && plugin.setup) {
      void plugin.setup(this.createRuntimeContext(stateKey));
    }
  }

  public registerAll(plugins: readonly WebGALPlugin<any>[]): void {
    for (const p of plugins) {
      this.register(p);
    }
  }

  public async setupAll(): Promise<void> {
    this.isSetup = true;
    for (const { plugin, stateKey } of this.plugins) {
      if (plugin.setup) {
        await plugin.setup(this.createRuntimeContext(stateKey));
      }
    }
  }

  public disposeAll(): void {
    for (const { plugin } of this.plugins) {
      plugin.dispose?.();
    }
    this.plugins = [];
    this.commands.clear();
    this.exprFunctions = {};
    this.sliceStates.clear();
    this.sliceDefs.clear();
    this.uiSlots.clear();
    this.emitUISlotsChanged();
    this.runtimeParserProvider = null;
    this.isSetup = false;
  }

  public hasPlugin(name: string): boolean {
    return this.plugins.some((p) => p.plugin.name === name);
  }

  public getPluginNames(): string[] {
    return this.plugins.map((p) => p.plugin.name);
  }

  public registerUISlot(slot: string, id: string, renderer: unknown): void {
    let list = this.uiSlots.get(slot);
    if (!list) {
      list = [];
      this.uiSlots.set(slot, list);
    }
    const existingIdx = list.findIndex((item) => item.id === id);
    if (existingIdx >= 0) {
      list[existingIdx] = { id, renderer };
    } else {
      list.push({ id, renderer });
    }
    this.emitUISlotsChanged();
  }

  public getUISlots<T = unknown>(slot: string): ReadonlyArray<{ id: string; renderer: T }> {
    return (this.uiSlots.get(slot) ?? []) as ReadonlyArray<{ id: string; renderer: T }>;
  }

  public hasUISlot(slot: string): boolean {
    const list = this.uiSlots.get(slot);
    return Boolean(list && list.length > 0);
  }

  public subscribeUISlots(listener: () => void): () => void {
    this.uiSlotListeners.add(listener);
    return () => this.uiSlotListeners.delete(listener);
  }

  private removeUISlotsById(id: string): void {
    let changed = false;
    for (const [slot, list] of this.uiSlots) {
      const next = list.filter((item) => item.id !== id);
      if (next.length !== list.length) {
        if (next.length === 0) {
          this.uiSlots.delete(slot);
        } else {
          this.uiSlots.set(slot, next);
        }
        changed = true;
      }
    }
    if (changed) {
      this.emitUISlotsChanged();
    }
  }

  private emitUISlotsChanged(): void {
    for (const listener of this.uiSlotListeners) {
      listener();
    }
  }

  public async emitGameInfoLoaded(gameConfig: Readonly<Record<string, unknown>>): Promise<void> {
    await Promise.all(
      this.plugins.map(({ plugin, stateKey }) =>
        plugin.onGameInfoLoaded?.(gameConfig, this.createRuntimeContext(stateKey)),
      ),
    );
  }

  public getCommand(name: string): IPluginCommandRuntime | undefined {
    return this.commands.get(name);
  }

  public getExprFunctions(): Readonly<Record<string, (...args: any[]) => unknown>> {
    return this.exprFunctions;
  }

  public registerRuntimeParser(provider: IRuntimeSceneParserProvider): void {
    this.runtimeParserProvider = provider;
  }

  public getRuntimeParser(): IRuntimeSceneParserProvider | null {
    return this.runtimeParserProvider;
  }

  public getSliceState<T = unknown>(key: string): T | undefined {
    return this.sliceStates.get(key) as T | undefined;
  }

  public setSliceState<T = unknown>(key: string, updater: T | ((prev: T) => T)): void {
    const prev = this.sliceStates.get(key) as T;
    const next = typeof updater === 'function' ? (updater as (p: T) => T)(prev) : updater;
    this.sliceStates.set(key, next);
  }

  public getAllSliceEntries(): IterableIterator<[string, unknown]> {
    return this.sliceStates.entries();
  }

  /**
   * Serialize all plugin state slices for SaveData / Backlog snapshots.
   */
  public serializeSlices(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, def] of this.sliceDefs) {
      const state = this.sliceStates.get(key);
      out[key] = def.serialize ? def.serialize(state) : shallowCloneIfObject(state);
    }
    return out;
  }

  /**
   * Restore plugin state slices from a save snapshot.
   * Missing slices (e.g. old saves before a plugin was added) safely fall back to `initialState()`.
   */
  public deserializeSlices(raw: Readonly<Record<string, unknown>> | undefined): void {
    for (const [key, def] of this.sliceDefs) {
      if (raw && Object.prototype.hasOwnProperty.call(raw, key) && raw[key] !== undefined) {
        this.sliceStates.set(key, def.deserialize ? def.deserialize(raw[key]) : shallowCloneIfObject(raw[key]));
      } else {
        this.sliceStates.set(key, def.initialState());
      }
    }
  }

  public resetSlices(): void {
    for (const [key, def] of this.sliceDefs) {
      this.sliceStates.set(key, def.initialState());
    }
  }

  public emitBeforeForward(): void {
    for (const { plugin, stateKey } of this.plugins) {
      plugin.onBeforeForward?.(this.createRuntimeContext(stateKey));
    }
  }

  public emitStageCommit(stage: unknown): void {
    for (const { plugin } of this.plugins) {
      plugin.onStageCommit?.(stage);
    }
  }

  private createRuntimeContext(stateKey?: string): IPluginRuntimeContext<any> {
    return {
      getState: () => (stateKey ? this.sliceStates.get(stateKey) : undefined),
      setState: (updater) => {
        if (stateKey) {
          this.setSliceState(stateKey, updater);
        }
      },
      getVar: (name) => this.varAccessors.getVar(name),
      setVar: (name, value, scope) => this.varAccessors.setVar(name, value, scope),
      registerRuntimeParser: (provider) => this.registerRuntimeParser(provider),
      registerUISlot: (slot, id, renderer) => this.registerUISlot(slot, id, renderer),
    };
  }
}

function shallowCloneIfObject(value: unknown): unknown {
  if (Array.isArray(value)) return value.slice();
  if (value && typeof value === 'object') return { ...(value as Record<string, unknown>) };
  return value;
}
