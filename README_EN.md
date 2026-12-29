# WebGAL-X

**An enhanced fork of [OpenWebGAL/WebGAL](https://github.com/OpenWebGAL/WebGAL) featuring AOT static compilation, a microkernel plugin architecture, and reusable visual novel engine adapters**

> **[中文文档](/README.md)** | Upstream: [OpenWebGAL/WebGAL](https://github.com/OpenWebGAL/WebGAL) | License: [MPL-2.0](./LICENSE)

WebGAL-X extends WebGAL with engineering capabilities built for large-scale visual novel releases and classic VN engine migrations: an **AOT static compiler (`@webgal/compiler` + `vite-plugin-webgal`)**, an **H-IR multi-frontend pipeline**, an **iterative microkernel VM**, a **dual-entry static plugin & preset system**, a **consumable ESM library (`webgal-engine`)**, and **7 built-in generic VN engine stage adapters**.

---

## Core Architecture Overview

| Layer | Highlights |
| --- | --- |
| **AOT Static Compiler** | Build-time lexing/parsing, 3-track macro compilation, constant folding, peephole optimization, and tiered static validation emitting compact `scene.ir.json` + sparse `scene.expr.js` + dev-only `scene.ir.map`. Default production bundles carry zero `webgal-parser` / `angular-expressions` dependencies. |
| **H-IR Multi-Frontend** | External engine converters can bypass `.txt` serialization and emit `HIRScene` JSON directly into `@webgal/compiler` (via `hirDir` in `vite-plugin-webgal`). |
| **Microkernel VM** | Iterative `while (true)` dispatch loop, explicit `VMState`, 5-layer variable scopes, read-only `stage` queries, unified `TimelineScheduler`, named synchronization barriers (`WAIT_PERFORM`), and stable persistence anchors (`checkpointId` / `label + sayOrdinal`). |
| **Standalone Game Projects** | `packages/webgal` ships as the `webgal-engine` ESM library. Scaffold standalone Vite game projects in one command via `yarn create-game`. |
| **External Text Tables** | `externalTextLocales` extracts dialogue & choice text into `locale/<lang>/<sceneId>.json` for IR-free hotfixes and runtime language switching. |
| **Built-in Enhancements** | CG/BGM/Scene Replay Gallery (`gallery.json`), read-segment skip (`Shift+S`), cloud save sync, Tips overlay (`tips.json`), title screen FX (`titleFx.json`), native stage resolution & portrait layout, inline clickable links, pixel-positioned figures, `Default_Language` startup control, and a parameterized Android offline shell (`packages/android-shell`). |

---

## Plugin System Architecture

WebGAL-X uses a **dual-entry static plugin contract** for both build-time safety and runtime tree-shaking:

1. **Build-time entry (`manifest.ts` / `*/manifests`)**: Pure metadata with **zero browser / DOM / Pixi / WASM dependencies**, safe to import directly inside `vite.config.ts`. Declares command `argSchema`, `autoNext`, `blockingInput`, `contentAssetType`, and compile-time `pureExprFunctions`.
2. **Runtime entry (`index.ts`)**: Implements `WebGALPlugin<TState>` and attaches to `PluginHost` with:
   - `commands`: Custom stage/system commands (`autoNext: true` or `blockingInput: true` interactive overlays)
   - `exprFunctions`: Runtime pure functions injected into `IEvalContext.fn`
   - `uiSlots`: React components mounted into engine UI slots (e.g. `'app-overlay'`)
   - `stateSlice`: Serializable state slices automatically persisted across saves, loads, and Backlog snapshots
   - Lifecycle hooks: `setup`, `onGameInfoLoaded`, `onBeforeForward`, `onStageCommit`, `dispose`

Unused plugins and adapters are automatically tree-shaken by Vite/Rollup.

### 1. Official Feature Plugins & Dual-Entry Presets

9 optional modules are decoupled from the microkernel and imported on demand from `webgal-engine/plugins/<name>`:

- `video`, `live2d`, `spine`, `flowchart`, `gallery`, `tips`, `title-fx`, `cloud-sync`, `steam`
- Optional runtime dynamic parser plugin: `@webgal/plugin-runtime-parser` (only needed for runtime `.txt` parsing or live snippet preview)

3 official dual-entry presets are provided (later plugins with the same `name` override preset defaults):

| Preset | Build-time (`webgal-engine/presets/manifests`) | Runtime | Included Modules |
| --- | --- | --- | --- |
| **minimal** | `minimalPresetManifest` | `webgal-engine/presets/minimal` | Pure microkernel (zero optional plugins, `shell.live2d = false`) |
| **classic-2d** | `classic2DPresetManifest` | `webgal-engine/presets/classic-2d` | `video`, `flowchart`, `gallery`, `tips`, `title-fx`, `cloud-sync` (`shell.live2d = false`) |
| **full** | `fullPresetManifest` | `webgal-engine/presets/full` | `classic-2d` + `live2d` + `steam` (`spine` opt-in, `shell.live2d = true`) |

### 2. Built-in Generic Engine Adapters (`webgal-engine/adapters/*`)

7 parameterized, title-agnostic stage adapter plugins are built in to accelerate classic VN engine migrations:

| Import Path | Target Engine | Key Commands | Options |
| --- | --- | --- | --- |
| `webgal-engine/adapters/bgi` | BGI / Ethornell | `bgiMask`, `bgiShake`, `bgiAnim`, `bgiPulse`, `bgiOnce` | None (generic defaults) |
| `webgal-engine/adapters/kagex` | KiriKiri / KAGEX | `kxCamera`, `kxQuake`, `kxLayer`, `kxFigureAction`, `kxRaster`, `kxStopAction`, `kxWaitAction`, `kxReset` | `stageWidth`, `stageHeight`, `amvCatalogUrl` |
| `webgal-engine/adapters/reallive` | Key RealLive / Siglus | `rlToneCurve`, `rlTint`, `rlWindow`, `rlScroll`, `rlWeather`, `rlGan`, `rlFlash`, `rlZoom`, `rlOverlay` | `toneCurvesUrl`, `ganAnimsUrl` |
| `webgal-engine/adapters/softpal` | Softpal / Pal | `spReset`, `spLoad`, `spProp`, `spChild`, `spBackbuffer`, `spBlit`, `spRenderTarget`, `spCls`, `spRun`, `spAnime`, `spAction`, `spActionStop`, `spWaitClick`, `spMovie`, `spShake`, `spFlash`, `spFx`, `spNvl`, `spTipsUnlock`, `spGrandEd` | `stageWidth`, `stageHeight`, `aniCatalogUrl`, `tipsCatalogUrl` |
| `webgal-engine/adapters/livemaker` | LiveMaker | `lmStageReset`, `lmLayerCreate`, `lmLayerChange`, `lmLayerDelete`, `lmBox`, `lmCaption`, `lmCinema`, `lmCinemaStop`, `lmMovie`, `lmMovieStop`, `lmSetProp`, `lmMotion`, `lmQuake`, `lmQuakeStop`, `lmFlip`, `lmAudioVol`, `lmWaitPlay`, `lmMediaPlay`, `lmTextbox`, `lmInput` | `stageWidth`, `stageHeight`, `lcmAnimsUrl`, `glossaryUrl` (opt-in) |
| `webgal-engine/adapters/ffd` | Littlewitch FFD System 5.x | `ffdReset`, `ffdCreate`, `ffdEnter`, `ffdExit`, `ffdDelete`, `ffdRename`, `ffdAnimate`, `ffdRequest`, `ffdWaitDecor`, `ffdSelect`, `ffdAudio`, `ffdEyecatch`, `ffdDate` | `assetsMapUrl`, `classesMapUrl` |
| `webgal-engine/adapters/org` | Orange Light / Generic Pixel-Alpha Hotspot & Shake | `screenShake`, `hotspotChoice` (alpha-mask pixel hit testing) | `stageWidth`, `stageHeight`, `defaultPrompt`, `hoverPromptPrefix` |

#### Wiring a Built-in Adapter in a Standalone Game Project

```ts
// vite.config.ts (build-time: pure metadata manifests only)
import { defineConfig } from 'vite';
import webgal from 'vite-plugin-webgal';
import { classic2DPresetManifest } from 'webgal-engine/presets/manifests';
import { kagexStageManifest } from 'webgal-engine/adapters/manifests';

export default defineConfig({
  plugins: [
    webgal({
      gameDir: './game',
      hirDir: './hir', // Optional: direct H-IR frontend directory
      presets: [classic2DPresetManifest],
      manifests: [kagexStageManifest],
      shell: true,
    }),
  ],
});
```

```ts
// src/game.config.ts (runtime: opt-in with custom options)
import { defineWebGALGame } from 'webgal-engine';
import { classic2DPreset } from 'webgal-engine/presets/classic-2d';
import { kagexStagePlugin } from 'webgal-engine/adapters/kagex';

export default defineWebGALGame({
  entryScene: 'start.txt',
  presets: [classic2DPreset()],
  plugins: [
    kagexStagePlugin({
      stageWidth: 1920,
      stageHeight: 1080,
      amvCatalogUrl: './game/amv_anims.json',
    }),
  ],
});
```

---

## Building a Custom Engine Adapter Plugin

When porting a new visual novel engine, split responsibilities cleanly:

- **Offline converter (emits `H-IR` JSON)**: Parsing/decompiling scripts, control flow, variables, labels, composite sprites, and standard backgrounds/figures/audio/transitions.
- **Runtime adapter plugin**: Engine-specific shaders/LUTs/raster waves, multi-layer compositing and parent-child transforms, frame animation catalogs, comic panels/balloons, pixel-perfect hotspot overlays, and custom input dialogs.

### Step 1: Pure Build-Time `manifest.ts`

```ts
import type { WebGALPluginManifest } from '@webgal/compiler/plugin';

// Must have zero window / document / Pixi / WebGAL runtime imports
export const myEngineStageManifest: WebGALPluginManifest = {
  name: 'my-engine-stage',
  version: '1.0.0',
  commands: {
    meLayer: {
      autoNext: true,
      argSchema: {
        slot: 'string',
        src: 'asset', // Validated against AssetIndexCache
        x: 'number',
        y: 'number',
        alpha: 'number',
      },
    },
    meHotspot: {
      blockingInput: true, // Suspends VM until ctx.resume() is called
      argSchema: { spec: 'string' },
    },
  },
  pureExprFunctions: {
    myClamp: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
  },
};
```

### Step 2: Runtime Plugin `index.ts`

```ts
import type { WebGALPlugin } from '@webgal/compiler/plugin';
import { WebGAL } from 'webgal-engine'; // Use '@/Core/WebGAL' for in-repo built-in adapters

export interface IMyEngineStageOptions {
  stageWidth?: number;
  stageHeight?: number;
}

export interface IMyEngineStageState {
  layers: Record<string, { src: string; x: number; y: number; alpha: number }>;
}

const SLICE_KEY = 'myEngineStage';

export const myEngineStagePlugin = (
  options?: IMyEngineStageOptions,
): WebGALPlugin<IMyEngineStageState> => {
  const stageW = options?.stageWidth ?? 1280;
  const stageH = options?.stageHeight ?? 720;

  return {
    name: 'my-engine-stage',
    version: '1.0.0',
    stateSlice: {
      key: SLICE_KEY,
      initialState: () => ({ layers: {} }),
      serialize: (s) => structuredClone(s),
      deserialize: (raw) => (raw && typeof raw === 'object' ? (raw as IMyEngineStageState) : { layers: {} }),
    },
    commands: {
      meLayer: {
        autoNext: true,
        execute(args, ctx) {
          void (WebGAL as any)?.gameplay?.pixiStage;
          void stageW;
          void stageH;
          ctx.setPluginState<IMyEngineStageState>(SLICE_KEY, (prev) => ({
            layers: {
              ...prev.layers,
              [String(args.slot ?? 'fg')]: {
                src: String(args.src ?? ''),
                x: Number(args.x ?? 0),
                y: Number(args.y ?? 0),
                alpha: Number(args.alpha ?? 1),
              },
            },
          }));
        },
      },
      meHotspot: {
        blockingInput: true,
        execute(_args, ctx) {
          ctx.resume({ setVars: { lastHotspot: 'door' }, jumpLabel: 'after_hotspot' });
        },
      },
    },
    dispose() {
      // Cancel rAF loops, remove listeners, destroy Pixi/DOM nodes
    },
  };
};

export { myEngineStageManifest } from './manifest';
```

### 5 Rules for Reusable Engine Adapters

1. **Save/Backlog-safe `stateSlice`**: Never store DOM/Pixi objects in `stateSlice`. Convert active animation timestamps to `elapsedMs` in `serialize()` (restoring in `deserialize()`), and drop transient flashes/shakes so loading a save never replays them.
2. **Stage integration & z-order**: Attach Pixi nodes to `WebGAL.gameplay.pixiStage.mainStageContainer` or `foregroundEffectsContainer` (or query targets via `getStageObjByKey`). Mount DOM/Canvas overlays inside `#pixiContianer` using local `clientWidth`/`clientHeight` to avoid `#root` double-scaling and stay cleanly beneath Controls, Backlog, and Title UI.
3. **Non-blocking vs. blocking commands**: Mark standard visual commands with `autoNext: true`. For interactive overlays awaiting user input, declare `blockingInput: true` and resume the VM via `ctx.resume({ setVars, jumpLabel, changeScene })`.
4. **Lifecycle & fast-skip handling**: Clean up all timers, listeners, and containers in `dispose()`, settle active animations in `onBeforeForward()`, and skip long transitions when `WebGAL.gameplay.isFast` is true.
5. **Parameterize resolution & catalogs**: Expose `stageWidth`, `stageHeight`, and optional external JSON catalog URLs as plugin options so the adapter works across titles; keep title-specific HUDs and minigames inside individual game repositories.

### Step 3: Registering & Contributing Back

- **Game-local use**: Pass your manifest to `vite.config.ts` (`manifests`) and your plugin factory to `src/game.config.ts` (`plugins`).
- **Built-in adapter**: Place under `packages/webgal/src/plugins/adapters/<engine>/`, register exports in `src/plugins/adapters/manifests.ts`, `vite.lib.config.ts`, `packages/webgal/package.json` (`exports` & `typesVersions`), and `types/lib/adapters/`, and add tests in `packages/webgal/test/engineAdapters.test.ts`.

---

## Quick Start

```powershell
# Build all workspace packages
corepack yarn build

# Build the reusable webgal-engine ESM library (packages/webgal/dist-lib/)
corepack yarn webgal:build-lib

# Scaffold a standalone game project (--preset: minimal | classic-2d | full)
corepack yarn create-game <target-dir> --name="My Game" --preset=classic-2d

# Run compiler and engine tests
corepack yarn compiler:test
corepack yarn webgal:test
```

For full technical documentation (Chinese):
- [AOT Architecture & Migration Guide](./dev-docs/移植通用增强功能使用与迁移指南.md)
- [Static Publishing Architecture Design](./dev-docs/静态化发布架构技术设计方案.md)
- [Android Offline Shell](./packages/android-shell/README.md)

---

## Credits & Upstream

WebGAL-X is maintained as a fork of [OpenWebGAL/WebGAL](https://github.com/OpenWebGAL/WebGAL) under the [MPL-2.0](./LICENSE) license.

- [WebGAL Visual Editor (WebGAL_Terre)](https://github.com/OpenWebGAL/WebGAL_Terre/)
- [WebGAL Official Docs](https://docs.openwebgal.com/en)
- [WebGAL Craft](https://github.com/A-kirami/webgal-craft)
- [webgal-language-tools](https://github.com/xiaoxustudio/webgal-language-tools)
