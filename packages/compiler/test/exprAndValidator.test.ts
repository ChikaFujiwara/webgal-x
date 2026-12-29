import { expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  AssetIndexCache,
  compileExpression,
  compileInterpolatedString,
  compileProject,
} from '../src/index.js';
import type { WebGALPluginManifest } from '../src/ir/plugin.js';

test('expression compiler compiles operators, stage queries, and rejects prototype pollution', () => {
  const res = compileExpression('affection >= 10 && stage.exists("fig-left")');
  expect(res.isConst).toBe(false);
  if (!res.isConst) {
    expect(res.code).toContain("ctx.get(\"affection\")");
    expect(res.code).toContain('ctx.stage.exists("fig-left")');
  }

  // Constant folding
  expect(compileExpression('2 + 3 * 4')).toEqual({ isConst: true, value: 14 });
  expect(compileExpression('clamp(150, 0, 100)')).toEqual({ isConst: true, value: 100 });

  // Prototype pollution blocked at compile time
  expect(() => compileExpression('obj.__proto__')).toThrow(/Forbidden/);
  expect(() => compileExpression('obj.constructor')).toThrow(/Forbidden/);
  expect(() => compileExpression('obj.prototype')).toThrow(/Forbidden/);
  // Dynamic indexing goes through ctx.prop guard
  const dyn = compileExpression('obj[key]');
  expect(dyn.isConst).toBe(false);
  if (!dyn.isConst) {
    expect(dyn.code).toContain('ctx.prop(');
  }
});

test('interpolation handles {var}, escaped \\{var\\}, and ignores JSON objects', () => {
  const interp = compileInterpolatedString('Hello {playerName}, day {day}!');
  expect(interp.isConst).toBe(false);
  if (!interp.isConst) {
    expect(interp.code).toContain('ctx.str("playerName")');
    expect(interp.code).toContain('ctx.str("day")');
  }

  // Escaped braces become literal with zero runtime expr
  expect(compileInterpolatedString('\\{bg\\} is literal')).toEqual({
    isConst: true,
    value: '{bg} is literal',
  });

  // JSON transform string MUST NOT be misidentified as variable interpolation
  const jsonStr = '{"position":{"x":500,"y":0}}';
  expect(compileInterpolatedString(jsonStr)).toEqual({
    isConst: true,
    value: jsonStr,
  });

  // Const folding inside interpolation
  expect(compileInterpolatedString('Hi {name}', { name: 'WebGAL' })).toEqual({
    isConst: true,
    value: 'Hi WebGAL',
  });
});

test('graded static validator catches missing/case-mismatched assets, missing labels, plugin argSchema, and honors contracts', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webgal-compiler-test-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'background'), { recursive: true });
    fs.mkdirSync(path.join(tmpDir, 'scene'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'background', 'Room.webp'), 'x');
    fs.writeFileSync(path.join(tmpDir, 'scene', 'start.txt'), [
      '; @subscenes: secret.txt',
      '; @assets: Room.webp',
      'changeBg:room.webp;',        // case mismatch -> Error
      'changeBg:missing.webp;',     // missing -> Error
      'changeBg:{dynBg};',          // dynamic -> Warning
      'jumpLabel:no_such_label;',   // missing label -> Error
      'badPlugin -count=notNum;',   // plugin argSchema -> Error
    ].join('\n'));
    fs.writeFileSync(path.join(tmpDir, 'scene', 'secret.txt'), 'Alice:secret;\n');

    const manifest: WebGALPluginManifest = {
      name: 'test-plugin',
      commands: {
        badPlugin: { argSchema: { count: 'number' } },
      },
    };

    const cacheFile = path.join(tmpDir, 'cache', 'asset-index.json');
    const res = compileProject({
      gameDir: tmpDir,
      entryScene: 'start.txt',
      manifests: [manifest],
      cacheFilePath: cacheFile,
    });

    const errCodes = res.errors.map((e) => e.code);
    expect(errCodes).toContain('E_ASSET_CASE_MISMATCH');
    expect(errCodes).toContain('E_MISSING_ASSET');
    expect(errCodes).toContain('E_MISSING_LABEL');
    expect(errCodes).toContain('E_PLUGIN_ARG_TYPE');
    expect(res.warnings.some((w) => w.code === 'W_DYNAMIC_ASSET')).toBe(true);
    // `@subscenes: secret.txt` keeps secret reachable in flowchart!
    expect(res.flowchartGraph.unreachable).toEqual([]);
    expect(res.flowchartGraph.edges.some((e) => e.from === 'start' && e.to === 'secret' && e.kind === 'contract')).toBe(true);

    // Second AssetIndexCache load hits mtime cache
    const cache2 = new AssetIndexCache(tmpDir, cacheFile);
    cache2.load();
    expect(cache2.cacheHitDirs).toContain('background');
    expect(cache2.cacheHitDirs).toContain('scene');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Node-only build-time imports have zero DOM/browser dependency', async () => {
  expect(typeof (globalThis as any).window).toBe('undefined');
  const compilerMod = await import('../src/index.js');
  const irMod = await import('../src/ir/index.js');
  expect(typeof compilerMod.compileProject).toBe('function');
  expect(typeof irMod.decodeCompiledScene).toBe('function');
});
