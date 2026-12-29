import { describe, expect, test } from 'vitest';
import { compileHIRScenes, type HIRScene } from '@webgal/compiler';
import { PluginHost } from '@/Core/plugin/pluginHost';
import {
  bgiStageManifest,
  ffdStageManifest,
  kagexStageManifest,
  lmStageManifest,
  orgBridgeManifest,
  realliveStageManifest,
  softpalStageManifest,
} from '@/plugins/adapters/manifests';
import { bgiStagePlugin } from '@/plugins/adapters/bgi';
import { kagexStagePlugin } from '@/plugins/adapters/kagex';
import { realliveStagePlugin } from '@/plugins/adapters/reallive';
import { softpalStagePlugin } from '@/plugins/adapters/softpal';
import { lmStagePlugin } from '@/plugins/adapters/livemaker';
import { ffdStagePlugin } from '@/plugins/adapters/ffd';
import { orgBridgePlugin } from '@/plugins/adapters/org';

const ALL_ADAPTERS = [
  { key: 'bgi', manifest: bgiStageManifest, create: () => bgiStagePlugin(), stateful: true },
  {
    key: 'kagex',
    manifest: kagexStageManifest,
    create: () => kagexStagePlugin({ stageWidth: 1280, stageHeight: 720 }),
    stateful: true,
  },
  {
    key: 'reallive',
    manifest: realliveStageManifest,
    create: () => realliveStagePlugin({ toneCurvesUrl: './game/custom_curves.json' }),
    stateful: true,
  },
  {
    key: 'softpal',
    manifest: softpalStageManifest,
    create: () => softpalStagePlugin({ stageWidth: 1280, stageHeight: 720 }),
    stateful: true,
  },
  {
    key: 'livemaker',
    manifest: lmStageManifest,
    create: () => lmStagePlugin({ stageWidth: 960, stageHeight: 540 }),
    stateful: true,
  },
  {
    key: 'ffd',
    manifest: ffdStageManifest,
    create: () => ffdStagePlugin({ assetsMapUrl: './game/custom_ffd_assets.json' }),
    stateful: true,
  },
  {
    key: 'org',
    manifest: orgBridgeManifest,
    create: () =>
      orgBridgePlugin({
        stageWidth: 960,
        stageHeight: 540,
        defaultPrompt: 'Click to inspect',
        hoverPromptPrefix: 'Inspect: ',
      }),
    stateful: false,
  },
] as const;

describe('Built-in generic VN engine adapters', () => {
  test('all 7 manifests have unique names and valid command schemas', () => {
    const seen = new Set<string>();
    for (const { manifest } of ALL_ADAPTERS) {
      expect(manifest.name).toBeTruthy();
      expect(seen.has(manifest.name)).toBe(false);
      seen.add(manifest.name);
      expect(manifest.commands).toBeDefined();
      expect(Object.keys(manifest.commands ?? {}).length).toBeGreaterThan(0);
    }
  });

  test('every adapter manifest command matches its runtime plugin handler', () => {
    const host = new PluginHost();
    for (const { manifest, create } of ALL_ADAPTERS) {
      const plugin = create();
      expect(plugin.name).toBe(manifest.name);

      const manifestCmds = Object.keys(manifest.commands ?? {}).sort();
      const runtimeCmds = Object.keys(plugin.commands ?? {}).sort();
      expect(runtimeCmds).toEqual(manifestCmds);

      host.register(plugin);
      for (const cmd of manifestCmds) {
        expect(host.getCommand(cmd)).toBeDefined();
      }
    }
    host.disposeAll();
  });

  test('stateful adapters round-trip serializeSlices/deserializeSlices and dispose cleanly in Node', () => {
    const host = new PluginHost();
    for (const { create, stateful } of ALL_ADAPTERS) {
      const plugin = create();
      if (stateful) {
        expect(plugin.stateSlice).toBeDefined();
      }
      host.register(plugin);
    }

    const snapshot = host.serializeSlices();
    const expectedKeys = ['bgiStage', 'kagexStage', 'realliveStage', 'softpalStage', 'lmStage', 'ffdStage'];
    for (const key of expectedKeys) {
      expect(Object.prototype.hasOwnProperty.call(snapshot, key)).toBe(true);
    }

    expect(() => host.deserializeSlices(snapshot)).not.toThrow();
    expect(() => host.deserializeSlices(undefined)).not.toThrow();
    expect(() => host.disposeAll()).not.toThrow();
  });

  test('@webgal/compiler compiles H-IR invoking all 7 engine adapter commands with zero errors', () => {
    const scene: HIRScene = {
      sceneId: 'adapter_smoke',
      sceneName: 'adapter_smoke.txt',
      sceneUrl: './game/scene/adapter_smoke.txt',
      filePath: 'adapter_smoke.txt',
      consts: {},
      contracts: { subScenes: [], assets: [] },
      macros: [],
      body: [
        {
          kind: 'cmd',
          cmdName: 'bgiShake',
          content: '',
          args: { target: 'stage-main', amp: 8, decayMs: 250 },
          spanStack: [{ file: 'adapter_smoke.txt', line: 1 }],
        },
        {
          kind: 'cmd',
          cmdName: 'kxCamera',
          content: '',
          args: { x: 10, y: 20, zoom: 110, duration: 300 },
          spanStack: [{ file: 'adapter_smoke.txt', line: 2 }],
        },
        {
          kind: 'cmd',
          cmdName: 'rlTint',
          content: '',
          args: { mode: 'sepia', color: '#704214', alpha: 0.4, duration: 200 },
          spanStack: [{ file: 'adapter_smoke.txt', line: 3 }],
        },
        {
          kind: 'cmd',
          cmdName: 'spLoad',
          content: '',
          args: { id: 1, src: 'bg01.webp', x: 0, y: 0, alpha: 255 },
          spanStack: [{ file: 'adapter_smoke.txt', line: 4 }],
        },
        {
          kind: 'cmd',
          cmdName: 'lmLayerCreate',
          content: '',
          args: { slot: 'fg1', src: 'hero.webp', priority: 10, alpha: 1 },
          spanStack: [{ file: 'adapter_smoke.txt', line: 5 }],
        },
        {
          kind: 'cmd',
          cmdName: 'ffdCreate',
          content: '',
          args: { type: 'window', name: 'panel1', data: '{}' },
          spanStack: [{ file: 'adapter_smoke.txt', line: 6 }],
        },
        {
          kind: 'cmd',
          cmdName: 'hotspotChoice',
          content: '',
          args: { spec: '[]' },
          spanStack: [{ file: 'adapter_smoke.txt', line: 7 }],
        },
      ],
    };

    const result = compileHIRScenes([scene], {
      pluginManifests: ALL_ADAPTERS.map((a) => a.manifest),
      dev: true,
    });
    const errors = result.diagnostics.filter((d) => d.severity === 'error');
    expect(errors).toEqual([]);
    expect(result.lowered).toHaveLength(1);
    expect(result.lowered[0].sceneJson.instructions.length).toBeGreaterThanOrEqual(7);
  });
});
