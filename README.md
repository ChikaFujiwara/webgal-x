# WebGAL-X

**基于 [OpenWebGAL/WebGAL](https://github.com/OpenWebGAL/WebGAL) 的静态化 AOT 编译、微内核插件架构与多引擎移植增强分支**

> **[English Version](/README_EN.md)** | 上游项目：[OpenWebGAL/WebGAL](https://github.com/OpenWebGAL/WebGAL) | 开源协议：[MPL-2.0](./LICENSE)

WebGAL-X 在保留 WebGAL 简洁创作体验的基础上，面向大型视觉小说工程化发布与经典 Galgame 引擎移植场景，引入了 **AOT 静态编译器（`@webgal/compiler` + `vite-plugin-webgal`）**、**H-IR 多前端中间表示**、**迭代式微内核 VM**、**双入口静态插件与 Preset 体系**、**预编译 ESM 引擎库（`webgal-engine`）** 以及 **7 个内置通用视觉小说引擎 Adapter 插件**。

---

## 核心特性总览

| 模块 | 能力说明 |
| --- | --- |
| **AOT 静态编译层** | 构建期完成词法/语法分析、三轨宏编译、常量折叠、窥孔优化与分级静态校验，输出紧凑 `scene.ir.json` + 稀疏 `scene.expr.js` + Dev 独立 `scene.ir.map`；默认生产包零 `webgal-parser` / `angular-expressions` 依赖。 |
| **H-IR 多前端管线** | 外部引擎转换器可跳过 `.txt` 文本序列化，直接输出 `HIRScene` JSON 接入 `@webgal/compiler` 中端（通过 `vite-plugin-webgal` 的 `hirDir` 配置）。 |
| **微内核 VM** | 迭代式 `while (true)` 调度循环、显式 `VMState`、5 层变量作用域、只读 `stage` 查询、`TimelineScheduler` 统一帧时钟、命名同步栅栏（`WAIT_PERFORM`）及稳定持久化锚点（`checkpointId` / `label + sayOrdinal`）。 |
| **独立游戏工程模式** | `packages/webgal` 以 `webgal-engine` ESM Library 导出，支持通过 `yarn create-game` 一键生成独立 Vite 游戏工程，无需在引擎仓库内“借壳”构建。 |
| **外置文本表** | 支持 `externalTextLocales` 将台词与选项文本抽离到 `locale/<lang>/<sceneId>.json`，支持免重编译 IR 热修与运行期切换语言。 |
| **内置增强能力** | CG 图鉴 / BGM 鉴赏 / 场景回想屋（`gallery.json`）、按场景跳已读（`Shift+S`）、云端存档同步、Tips 浮层（`tips.json`）、标题演出（`titleFx.json`）、舞台原生分辨率与竖屏布局、行内超链接、立绘像素坐标定位、默认语言控制（`Default_Language`）及参数化 Android 离线壳（`packages/android-shell`）。 |

---

## 当前插件系统架构

WebGAL-X 采用**双入口静态插件协议（Dual-Entry Static Plugin Contract）**，兼顾构建期静态校验与运行期 Tree-shaking：

1. **构建期入口（`manifest.ts` / `*/manifests`）**：纯元数据声明，**零浏览器 / DOM / Pixi / WASM 依赖**，可直接在 Node.js（`vite.config.ts`）中导入。用于向编译器注册命令 `argSchema`、`autoNext`、`blockingInput`、`contentAssetType` 与 `pureExprFunctions`（编译期常量折叠）。
2. **运行期入口（`index.ts`）**：实现 `WebGALPlugin<TState>`，向浏览器端 `PluginHost` 注册：
   - `commands`：自定义演出/系统命令（支持 `autoNext: true` 非阻塞与 `blockingInput: true` 挂起 VM 交互覆层）
   - `exprFunctions`：运行期表达式纯函数（注入 `IEvalContext.fn`）
   - `uiSlots`：向引擎 UI 插槽（如 `'app-overlay'`）动态挂载 React 组件
   - `stateSlice`：可序列化插件状态切片，自动参与存档 / 读档 / Backlog 快照与恢复
   - 生命周期钩子：`setup`、`onGameInfoLoaded`、`onBeforeForward`、`onStageCommit`、`dispose`

未引入的插件与 Adapter 不会进入最终产物，由 Rollup/Vite 自动 Tree-shaking。

### 1. 官方功能插件与双入口 Preset

9 个官方可选模块已从微内核解耦为按需加载的插件（均支持 `webgal-engine/plugins/<name>` 单独导入）：

- `video`、`live2d`、`spine`、`flowchart`、`gallery`、`tips`、`title-fx`、`cloud-sync`、`steam`
- 可选动态解析插件：`@webgal/plugin-runtime-parser`（仅在需要运行期解析外部 `.txt` 或实时片段预览时挂载）

官方提供 3 套双入口 Preset（后注册的同名插件自动覆写 Preset 默认配置）：

| Preset | 构建期入口（`webgal-engine/presets/manifests`） | 运行期入口 | 默认包含 |
| --- | --- | --- | --- |
| **minimal** | `minimalPresetManifest` | `webgal-engine/presets/minimal` | 纯微内核（零可选插件，`shell.live2d = false`） |
| **classic-2d** | `classic2DPresetManifest` | `webgal-engine/presets/classic-2d` | `video`、`flowchart`、`gallery`、`tips`、`title-fx`、`cloud-sync`（`shell.live2d = false`） |
| **full** | `fullPresetManifest` | `webgal-engine/presets/full` | `classic-2d` + `live2d` + `steam`（`spine` 按需追加，`shell.live2d = true`） |

### 2. 内置通用引擎 Adapter（`webgal-engine/adapters/*`）

为简化经典视觉小说引擎的迁移，WebGAL-X 已内置 7 个参数化、去作品耦合的通用舞台 Adapter 插件：

| 导入路径 | 对应引擎 | 核心命令示例 | 可选参数（Options） |
| --- | --- | --- | --- |
| `webgal-engine/adapters/bgi` | BGI / Ethornell | `bgiMask`, `bgiShake`, `bgiAnim`, `bgiPulse`, `bgiOnce` | 无（全默认通用） |
| `webgal-engine/adapters/kagex` | KiriKiri / KAGEX | `kxCamera`, `kxQuake`, `kxLayer`, `kxFigureAction`, `kxRaster`, `kxStopAction`, `kxWaitAction`, `kxReset` | `stageWidth`, `stageHeight`, `amvCatalogUrl` |
| `webgal-engine/adapters/reallive` | Key RealLive / Siglus | `rlToneCurve`, `rlTint`, `rlWindow`, `rlScroll`, `rlWeather`, `rlGan`, `rlFlash`, `rlZoom`, `rlOverlay` | `toneCurvesUrl`, `ganAnimsUrl` |
| `webgal-engine/adapters/softpal` | Softpal / Pal | `spReset`, `spLoad`, `spProp`, `spChild`, `spBackbuffer`, `spBlit`, `spRenderTarget`, `spCls`, `spRun`, `spAnime`, `spAction`, `spActionStop`, `spWaitClick`, `spMovie`, `spShake`, `spFlash`, `spFx`, `spNvl`, `spTipsUnlock`, `spGrandEd` | `stageWidth`, `stageHeight`, `aniCatalogUrl`, `tipsCatalogUrl` |
| `webgal-engine/adapters/livemaker` | LiveMaker | `lmStageReset`, `lmLayerCreate`, `lmLayerChange`, `lmLayerDelete`, `lmBox`, `lmCaption`, `lmCinema`, `lmCinemaStop`, `lmMovie`, `lmMovieStop`, `lmSetProp`, `lmMotion`, `lmQuake`, `lmQuakeStop`, `lmFlip`, `lmAudioVol`, `lmWaitPlay`, `lmMediaPlay`, `lmTextbox`, `lmInput` | `stageWidth`, `stageHeight`, `lcmAnimsUrl`, `glossaryUrl`（默认关闭） |
| `webgal-engine/adapters/ffd` | Littlewitch FFD System 5.x | `ffdReset`, `ffdCreate`, `ffdEnter`, `ffdExit`, `ffdDelete`, `ffdRename`, `ffdAnimate`, `ffdRequest`, `ffdWaitDecor`, `ffdSelect`, `ffdAudio`, `ffdEyecatch`, `ffdDate` | `assetsMapUrl`, `classesMapUrl` |
| `webgal-engine/adapters/org` | Orange Light / 通用像素热区与震屏 | `screenShake`, `hotspotChoice`（Alpha 掩码像素级命中检测） | `stageWidth`, `stageHeight`, `defaultPrompt`, `hoverPromptPrefix` |

#### 在独立游戏工程中启用内置 Adapter

```ts
// vite.config.ts（构建期：仅引入纯元数据 manifests）
import { defineConfig } from 'vite';
import webgal from 'vite-plugin-webgal';
import { classic2DPresetManifest } from 'webgal-engine/presets/manifests';
import { kagexStageManifest } from 'webgal-engine/adapters/manifests';

export default defineConfig({
  plugins: [
    webgal({
      gameDir: './game',
      hirDir: './hir', // 可选：外部前端直出 H-IR 目录
      presets: [classic2DPresetManifest],
      manifests: [kagexStageManifest],
      shell: true,
    }),
  ],
});
```

```ts
// src/game.config.ts（运行期：按需装配并传入自定义参数）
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

## 其他引擎插件 Adapter 开发指南

迁移一个新的视觉小说引擎时，建议遵循 **“离线语义降级 + 运行期舞台 Adapter”** 的分层边界：

- **放进离线转换器（输出 `H-IR` JSON）**：剧本解析、字节码反编译、标签与变量映射、立绘差分拼合、常规背景/立绘/音频/转场等 WebGAL 原生可表达的指令。
- **放进运行期 Adapter 插件**：目标引擎独有的滤镜/LUT/光栅波纹、多图层合成与父子变换、帧动画播放器（GAN/AMV/LCM）、漫画分镜/气泡、像素级热区交互、定制输入弹窗等。

### Step 1：编写构建期纯元数据 `manifest.ts`

```ts
import type { WebGALPluginManifest } from '@webgal/compiler/plugin';

// 禁止导入任何 window / document / Pixi / WebGAL 运行时模块
export const myEngineStageManifest: WebGALPluginManifest = {
  name: 'my-engine-stage',
  version: '1.0.0',
  commands: {
    meLayer: {
      autoNext: true,
      argSchema: {
        slot: 'string',
        src: 'asset', // 参与 AssetIndexCache 存在性与大小写校验
        x: 'number',
        y: 'number',
        alpha: 'number',
      },
    },
    meHotspot: {
      blockingInput: true, // 声明后 VM 会挂起至 SUSPENDED_INPUT，等待 ctx.resume()
      argSchema: {
        spec: 'string',
      },
    },
  },
  pureExprFunctions: {
    // 可选：纯函数可在构建期直接参与常量折叠
    myClamp: (v: number, min: number, max: number) => Math.max(min, Math.min(max, v)),
  },
};
```

### Step 2：编写运行期插件 `index.ts`

```ts
import type { WebGALPlugin } from '@webgal/compiler/plugin';
import { WebGAL } from 'webgal-engine'; // 在本仓库内置 Adapter 中请改用 '@/Core/WebGAL'

export interface IMyEngineStageOptions {
  stageWidth?: number;
  stageHeight?: number;
  catalogUrl?: string;
}

export interface IMyEngineStageState {
  layers: Record<string, { src: string; x: number; y: number; alpha: number; elapsedMs?: number }>;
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
      // 规则 1：存档时把时间戳转为 elapsedMs，并丢弃闪光/震屏等瞬态效果
      serialize: (s) => structuredClone(s),
      deserialize: (raw) => (raw && typeof raw === 'object' ? (raw as IMyEngineStageState) : { layers: {} }),
    },
    commands: {
      meLayer: {
        autoNext: true,
        execute(args, ctx) {
          // 规则 2：通过 WebGAL.gameplay.pixiStage 操作舞台容器，或把 DOM/Canvas 覆层挂进 #pixiContianer
          const pixiStage = (WebGAL as any)?.gameplay?.pixiStage;
          void pixiStage;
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
          // 规则 3：blockingInput 交互完成后必须调用 ctx.resume() 恢复 VM
          ctx.resume({
            setVars: { lastHotspot: 'door' },
            jumpLabel: 'after_hotspot',
          });
        },
      },
    },
    onBeforeForward() {
      // 规则 4：支持点击快进时立即结算活跃动画，并检查 WebGAL.gameplay.isFast 跳过长过渡
    },
    dispose() {
      // 清理 rAF / 定时器 / 事件监听 / Pixi 容器 / DOM 节点
    },
  };
};

export { myEngineStageManifest } from './manifest';
```

### 编写通用 Adapter 的 5 条工程准则

1. **存档与 Backlog 安全**：`stateSlice` 中禁止存放 DOM/Pixi 实例或未序列化的闭包；动画时间在 `serialize` 中转为 `elapsedMs`，瞬态闪屏/震屏在读档时清空，避免读档重放。
2. **渲染层挂接与坐标一致**：
   - 使用 Pixi 时优先挂接到 `WebGAL.gameplay.pixiStage.mainStageContainer` / `foregroundEffectsContainer`（或通过 `getStageObjByKey` 获取目标立绘容器）。
   - 使用 DOM/Canvas 覆层时推荐挂载到 `#pixiContianer` 内使用局部宽高（避免 `#root` 缩放导致双重 transform），保证覆层处于画布之上、控制栏 / Backlog / 标题页之下。
3. **区分非阻塞与阻塞交互**：普通演出命令声明 `autoNext: true`；需要等待玩家点击热区、选择、输入文本的命令声明 `blockingInput: true` 并通过 `ctx.resume({ setVars, jumpLabel, changeScene })` 恢复 VM。
4. **生命周期与快进兼容**：在 `dispose()` 中彻底回收 `requestAnimationFrame`、监听器与资源；在 `onBeforeForward()` 中及时结算当前演出，在动画循环内尊重 `WebGAL.gameplay.isFast`。
5. **参数化与解耦**：把 `stageWidth` / `stageHeight` 和外部 JSON 目录 URL（如 `amvCatalogUrl`、`glossaryUrl`）抽为可选参数，保持引擎级 Adapter 可跨多部作品复用；而单一作品独有的 HUD、角色主题或小游戏应保留在各游戏工程的 `src/plugins/` 目录中。

### Step 3：接入与回馈到 WebGAL-X

- **在单游戏工程中使用**：将 `manifest.ts` 传入 `vite.config.ts` 的 `manifests`，将插件工厂传入 `src/game.config.ts` 的 `plugins`。
- **沉淀为内置 Adapter**：放到 `packages/webgal/src/plugins/adapters/<engine>/`，同时在 `src/plugins/adapters/manifests.ts`、`vite.lib.config.ts`、`packages/webgal/package.json`（`exports` & `typesVersions`）与 `types/lib/adapters/` 中登记导出，并在 `packages/webgal/test/engineAdapters.test.ts` 中补充契约与编译测试。

---

## 快速开始与常用命令

```powershell
# 1. 在仓库根目录构建全部工作区包
corepack yarn build

# 2. 构建预编译 ESM 引擎库（输出至 packages/webgal/dist-lib/）
corepack yarn webgal:build-lib

# 3. 一键创建独立游戏工程（--preset 可选 minimal | classic-2d | full）
corepack yarn create-game <目标目录> --name="我的游戏" --preset=classic-2d

# 4. 运行测试
corepack yarn compiler:test
corepack yarn webgal:test
```

更多架构细节与迁移说明请阅读：
- [静态化发布架构与移植增强指南](./dev-docs/移植通用增强功能使用与迁移指南.md)
- [静态化发布架构技术设计方案](./dev-docs/静态化发布架构技术设计方案.md)
- [Android 离线壳说明](./packages/android-shell/README.md)

---

## 致谢与上游生态

WebGAL-X 基于 [OpenWebGAL/WebGAL](https://github.com/OpenWebGAL/WebGAL) 持续演化，遵循相同的 [MPL-2.0](./LICENSE) 开源协议。

- [WebGAL 图形化编辑器 (WebGAL_Terre)](https://github.com/OpenWebGAL/WebGAL_Terre/)
- [WebGAL 官方文档](https://docs.openwebgal.com/)
- [WebGAL Craft](https://github.com/A-kirami/webgal-craft)
- [webgal-language-tools](https://github.com/xiaoxustudio/webgal-language-tools)
