import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  compileProject,
  defineWebGALBuildPreset,
  defineWebGALPreset,
  flattenRuntimePresets,
  lowerHIRScene,
  parseWebGALSceneToHIR,
  resolveBuildPresets,
  validateHIRScene,
} from '../src/index.js';

describe('Phase 3: Presets, External Text Tables & H-IR Validation', () => {
  test('resolveBuildPresets flattens nested presets, deduplicates manifests, and infers shell.live2d', () => {
    const base = defineWebGALBuildPreset({
      name: 'base',
      manifests: [
        { name: '@webgal/plugin-video', version: '0.1.0', commands: { playVideo: { contentAssetType: 'video' } } },
        { name: '@webgal/plugin-tips', version: '0.1.0' },
      ],
    });
    const full = defineWebGALBuildPreset({
      name: 'full',
      presets: [base],
      manifests: [
        { name: '@webgal/plugin-tips', version: '0.2.0' },
        { name: '@webgal/plugin-live2d', version: '0.1.0' },
      ],
    });

    const resolved = resolveBuildPresets([full]);
    expect(resolved.manifests.map((m) => m.name)).toEqual([
      '@webgal/plugin-video',
      '@webgal/plugin-tips',
      '@webgal/plugin-live2d',
    ]);
    // Last wins on duplicate plugin name
    expect(resolved.manifests.find((m) => m.name === '@webgal/plugin-tips')?.version).toBe('0.2.0');
    // Auto-detected Live2D shell flag
    expect(resolved.shell.live2d).toBe(true);

    const noL2d = resolveBuildPresets([base]);
    expect(noL2d.shell.live2d).toBeUndefined();

    const explicitOff = resolveBuildPresets([
      defineWebGALBuildPreset({
        name: 'override',
        presets: [full],
        manifests: [],
        shell: { live2d: false },
      }),
    ]);
    expect(explicitOff.shell.live2d).toBe(false);
  });

  test('flattenRuntimePresets merges nested presets and lets extra plugins override by name', () => {
    const p1 = defineWebGALPreset({
      name: 'p1',
      plugins: [
        { name: 'a', version: '1' },
        { name: 'b', version: '1' },
      ],
    });
    const p2 = defineWebGALPreset({
      name: 'p2',
      presets: [p1],
      plugins: [{ name: 'b', version: '2' }],
    });

    const flat = flattenRuntimePresets([p2], [{ name: 'a', version: 'override' }, { name: 'c', version: '1' }]);
    expect(flat.map((p) => `${p.name}@${p.version}`)).toEqual(['a@override', 'b@2', 'c@1']);
  });

  test('external text extraction strips inline dialogue/choice text while preserving vars and folding consts', () => {
    const script = [
      '; @const: HERO=艾琳',
      '艾琳: 你好，{playerName}，我是{HERO}。;',
      'choose:选项A:labelA|选项B:labelB;',
      'label:labelA;',
      'end;',
      'label:labelB;',
      'end;',
    ].join('\n');

    const { scene } = parseWebGALSceneToHIR(script, 'ch1.txt', './game/scene/ch1.txt', 'scene/ch1.txt');
    const lowered = lowerHIRScene(scene, {
      externalText: { enabled: true, defaultLocale: 'zh-CN', stripInlineText: true },
    });

    expect(lowered.textTable).toBeDefined();
    expect(lowered.textTable!.locale).toBe('zh-CN');
    expect(lowered.textTable!.entries['ch1_s0']).toEqual({
      text: '你好，{playerName}，我是艾琳。',
      speaker: '艾琳',
    });
    expect(lowered.textTable!.entries['ch1_c0_0']).toEqual({ text: '选项A' });
    expect(lowered.textTable!.entries['ch1_c0_1']).toEqual({ text: '选项B' });

    // Inline text is stripped from compiled IR and exprs
    const sayInstr = lowered.instructions.find((i) => i.cmdName === 'say');
    expect(sayInstr?.textId).toBe('ch1_s0');
    expect(sayInstr?.staticArgs?.content).toBeUndefined();
    expect(sayInstr?.staticArgs?.speaker).toBeUndefined();
    expect(lowered.exprCodes.join('\n')).not.toContain('你好');

    const chooseInstr = lowered.instructions.find((i) => i.cmdName === 'choose');
    expect(chooseInstr?.staticArgs?.content).toBeUndefined();
    expect(chooseInstr?.choices?.[0].textId).toBe('ch1_c0_0');
    expect(chooseInstr?.choices?.[0].label).toBeUndefined();
    expect(chooseInstr?.choices?.[0].target).toBe('labelA');
  });

  test('compileProject merges disk locale override JSON into external text tables', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webgal-p3-i18n-'));
    try {
      fs.mkdirSync(path.join(tmp, 'scene'), { recursive: true });
      fs.mkdirSync(path.join(tmp, 'locale', 'en'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'scene', 'start.txt'), '主角: 你好世界;\n', 'utf-8');
      fs.writeFileSync(
        path.join(tmp, 'locale', 'en', 'start.json'),
        JSON.stringify({
          entries: {
            start_s0: { text: 'Hello World!', speaker: 'Hero' },
          },
        }),
        'utf-8',
      );

      const res = compileProject({
        gameDir: tmp,
        entryScene: 'start.txt',
        externalTextLocales: ['zh-CN', 'en'],
        cacheFilePath: path.join(tmp, 'cache.json'),
      });

      expect(res.textLocales).toEqual(['zh-CN', 'en']);
      expect(res.defaultTextLocale).toBe('zh-CN');
      expect(res.textTables.get('zh-CN')?.get('start')?.entries['start_s0']?.text).toBe('你好世界');
      expect(res.textTables.get('en')?.get('start')?.entries['start_s0']).toEqual({
        text: 'Hello World!',
        speaker: 'Hero',
      });
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('playVideo manifest reuses existing SCRIPT_CONFIG scriptType so video asset URL resolves correctly', () => {
    const { scene } = parseWebGALSceneToHIR('playVideo:op.mp4 -skipOff;', 'start.txt', './game/scene/start.txt', 'scene/start.txt', {
      manifests: [
        {
          name: '@webgal/plugin-video',
          commands: {
            playVideo: { argSchema: { skipOff: 'boolean' }, contentAssetType: 'video' },
          },
        },
      ],
    });
    const lowered = lowerHIRScene(scene, {
      manifests: [
        {
          name: '@webgal/plugin-video',
          commands: {
            playVideo: { argSchema: { skipOff: 'boolean' }, contentAssetType: 'video' },
          },
        },
      ],
    });
    const asset = lowered.sceneJson.assets.find((a) => a.type === 'video');
    expect(asset?.url).toBe('./game/video/op.mp4');
  });

  test('validateHIRScene accepts valid H-IR and reports malformed nodes', () => {
    const valid = validateHIRScene({
      sceneId: 'ch01',
      sceneName: 'ch01',
      sceneUrl: './game/scene/ch01.txt',
      filePath: 'ch01.ks',
      consts: {},
      contracts: { subScenes: [], assets: [] },
      macros: [],
      body: [
        {
          kind: 'cmd',
          cmdName: 'say',
          content: 'Hi',
          args: { speaker: 'Alice' },
          spanStack: [{ file: 'ch01.ks', line: 1 }],
        },
      ],
    });
    expect(valid.valid).toBe(true);
    expect(valid.errors).toEqual([]);

    const invalid = validateHIRScene({
      sceneId: '',
      body: [{ kind: 'bogus' }, { kind: 'setVar', key: 'x', valueExpr: '1', scope: 'invalid_scope' }],
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.length).toBeGreaterThanOrEqual(3);
  });
});
