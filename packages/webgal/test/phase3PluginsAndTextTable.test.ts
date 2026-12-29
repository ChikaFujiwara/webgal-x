import { describe, expect, test, vi } from 'vitest';
import { flattenRuntimePresets } from '@webgal/compiler/plugin';
import { PluginHost } from '@/Core/plugin/pluginHost';
import {
  createNoopFlowchartService,
  createNoopGalleryService,
  createNoopLive2DService,
  createNoopSpineService,
  createNoopSteamService,
  createNoopTipsService,
  createNoopTitleFxService,
} from '@/Core/plugin/optionalServices';
import { TextTableManager } from '@/Core/Modules/textTable';
import type { IEvalContext } from '@webgal/compiler/ir';

const makeEvalCtx = (vars: Record<string, unknown>): IEvalContext => ({
  get: (k) => vars[k],
  str: (k) => (vars[k] === undefined ? '' : String(vars[k])),
  prop: (obj, key) => (obj && typeof obj === 'object' ? (obj as Record<string, unknown>)[String(key)] : undefined),
  stage: {
    exists: () => false,
    figure: () => undefined,
    bg: () => undefined,
    layerVisible: () => false,
  },
  fn: {},
});

describe('Phase 3: Microkernel Optional Stubs, PluginHost UI Slots & TextTableManager', () => {
  test('no-op optional service stubs are safe with zero plugins loaded', async () => {
    const fc = createNoopFlowchartService();
    const gal = createNoopGalleryService();
    const tips = createNoopTipsService();
    const fx = createNoopTitleFxService();
    const steam = createNoopSteamService();
    const l2d = createNoopLive2DService();
    const spine = createNoopSpineService();

    expect(fc.getVisibleFlowcharts()).toEqual([]);
    expect(await fc.exportProgress()).toEqual({ unlocked: [], snapshots: {} });
    expect(gal.hasGallery()).toBe(false);
    expect(tips.hasTips()).toBe(false);
    expect(fx.hasTitleFx()).toBe(false);
    expect(await steam.unlockAchievement('ACH_1')).toBe(false);
    expect(l2d.isAvailable).toBe(false);
    await expect(l2d.ready).resolves.toBeUndefined();
    expect(spine.isAvailable).toBe(false);
  });

  test('PluginHost manages uiSlots, subscriptions, replacement cleanup, and onGameInfoLoaded', async () => {
    const host = new PluginHost();
    const onSlotChange = vi.fn();
    const onConfig = vi.fn();
    const CompA = () => null;
    const CompB = () => null;

    const unsub = host.subscribeUISlots(onSlotChange);

    host.register({
      name: 'plugin-a',
      uiSlots: { 'app-overlay': CompA },
      onGameInfoLoaded: onConfig,
    });
    expect(host.hasUISlot('app-overlay')).toBe(true);
    expect(host.getUISlots('app-overlay')).toEqual([{ id: 'plugin-a', renderer: CompA }]);
    expect(onSlotChange).toHaveBeenCalledTimes(1);

    // Replace plugin-a with new renderer
    host.register({
      name: 'plugin-a',
      uiSlots: { 'app-overlay': CompB },
      onGameInfoLoaded: onConfig,
    });
    expect(host.getUISlots('app-overlay')).toEqual([{ id: 'plugin-a', renderer: CompB }]);

    await host.emitGameInfoLoaded({ Enable_flowchart: true });
    expect(onConfig).toHaveBeenCalledWith({ Enable_flowchart: true }, expect.any(Object));

    unsub();
    host.disposeAll();
    expect(host.hasUISlot('app-overlay')).toBe(false);
  });

  test('flattenRuntimePresets supports overriding preset plugin configs', () => {
    const resolved = flattenRuntimePresets(
      [
        {
          name: 'preset-test',
          plugins: [
            { name: 'cloud', version: 'default' },
            { name: 'tips', version: '1.0' },
          ],
        },
      ],
      [{ name: 'cloud', version: 'custom' }],
    );
    expect(resolved.map((p) => `${p.name}:${p.version}`)).toEqual(['cloud:custom', 'tips:1.0']);
  });

  test('TextTableManager resolves textId, interpolates vars, falls back to defaultLocale, and maps UI languages', async () => {
    const mgr = new TextTableManager();
    mgr.configure({ locales: ['zh-CN', 'en', 'ja-JP'], defaultLocale: 'zh-CN' });
    mgr.setTextTable('zh-CN', 'ch1', {
      sceneId: 'ch1',
      locale: 'zh-CN',
      entries: {
        s0: { text: '你好，{playerName}！', speaker: '主角' },
        s1: { text: '仅中文兜底' },
      },
    });
    mgr.setTextTable('en', 'ch1', {
      sceneId: 'ch1',
      locale: 'en',
      entries: {
        s0: { text: 'Hello, {playerName}!', speaker: 'Hero' },
      },
    });

    const evalCtx = makeEvalCtx({ playerName: 'Alice' });
    expect(mgr.resolveSayText('ch1', 's0', evalCtx, 'fallback')).toEqual({
      content: '你好，Alice！',
      speaker: '主角',
    });

    await mgr.setLocaleForUiLanguage('en');
    expect(mgr.getActiveLocale()).toBe('en');
    expect(mgr.resolveSayText('ch1', 's0', evalCtx, 'fallback')).toEqual({
      content: 'Hello, Alice!',
      speaker: 'Hero',
    });
    // Missing key in 'en' falls back to defaultLocale 'zh-CN'
    expect(mgr.resolveSayText('ch1', 's1', evalCtx, 'fallback')).toEqual({
      content: '仅中文兜底',
    });

    await mgr.setLocaleForUiLanguage('jp');
    expect(mgr.getActiveLocale()).toBe('ja-JP');

    // JSON-like escaped braces remain intact
    expect(mgr.interpolateTemplate('escaped \\{raw\\} and {playerName}', evalCtx)).toBe(
      'escaped {raw} and Alice',
    );
  });
});
