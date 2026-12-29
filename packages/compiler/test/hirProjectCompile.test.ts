import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { compileProject, decodeCompiledScene, InstrFlags, type HIRScene } from '../src/index.js';

const tmpDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('compileProject with external H-IR directory', () => {
  it('compiles external *.hir.json scenes with zero .txt files and validates disk assets case-sensitively', () => {
    const root = makeTempDir('webgal-hir-test-');
    const gameDir = path.join(root, 'game');
    const hirDir = path.join(root, 'hir');
    fs.mkdirSync(path.join(gameDir, 'background'), { recursive: true });
    fs.mkdirSync(path.join(gameDir, 'se'), { recursive: true });
    fs.mkdirSync(hirDir, { recursive: true });

    fs.writeFileSync(path.join(gameDir, 'config.txt'), 'Game_name:HIRTest;\nGame_key:hirtest;\n', 'utf-8');
    fs.writeFileSync(path.join(gameDir, 'background', 'bg01.webp'), 'fake');
    fs.writeFileSync(path.join(gameDir, 'se', 'hit.ogg'), 'fake');

    const startScene: HIRScene = {
      sceneId: 'start',
      sceneName: 'start.ks',
      sceneUrl: './game/scene/start.txt',
      filePath: 'krkr/start.ks',
      macros: [],
      consts: {},
      contracts: { subScenes: [], assets: [] },
      body: [
        {
          kind: 'cmd',
          cmdName: 'changeBg',
          content: './game/background/bg01.webp',
          args: {},
          next: true,
          spanStack: [{ file: 'krkr/start.ks', line: 1 }],
        },
        {
          kind: 'cmd',
          cmdName: 'playEffect',
          content: './game/se/hit.ogg',
          args: { channel: 'se_0' },
          next: true,
          spanStack: [{ file: 'krkr/start.ks', line: 2 }],
        },
        {
          kind: 'cmd',
          cmdName: 'say',
          content: '测试;冒号:竖线|反斜杠\\全保留。',
          args: { speaker: '测试员' },
          checkpointId: 'start_intro',
          spanStack: [{ file: 'krkr/start.ks', line: 3 }],
        },
        {
          kind: 'cmd',
          cmdName: 'changeScene',
          content: './game/scene/next_ep.txt',
          args: {},
          spanStack: [{ file: 'krkr/start.ks', line: 4 }],
        },
      ],
    };

    const nextScene: HIRScene = {
      sceneId: 'next_ep',
      sceneName: 'next_ep.ks',
      sceneUrl: './game/scene/next_ep.txt',
      filePath: 'krkr/next_ep.ks',
      macros: [],
      consts: {},
      contracts: { subScenes: [], assets: [] },
      body: [
        {
          kind: 'cmd',
          cmdName: 'end',
          content: '',
          args: {},
          spanStack: [{ file: 'krkr/next_ep.ks', line: 1 }],
        },
      ],
    };

    fs.writeFileSync(path.join(hirDir, 'start.hir.json'), JSON.stringify(startScene), 'utf-8');
    fs.writeFileSync(path.join(hirDir, 'next_ep.hir.json'), JSON.stringify(nextScene), 'utf-8');

    const res = compileProject({
      gameDir,
      hirDir,
      entryScene: 'start',
      cacheFilePath: path.join(root, 'asset-cache.json'),
      dev: true,
    });

    expect(res.errors).toEqual([]);
    expect(res.scenes.size).toBe(2);
    expect(res.scenes.has('start')).toBe(true);
    expect(res.scenes.has('next_ep')).toBe(true);
    expect(res.flowchartGraph.edges.some((e) => e.from === 'start' && e.to === 'next_ep')).toBe(true);
    expect(res.scenes.get('start')?.sourceMapJson).toContain('krkr/start.ks');
    expect(res.scenes.get('start')?.irJson).toContain('start_intro');
  });

  it('reports E_ASSET_CASE_MISMATCH for case-wrong literal assets in H-IR', () => {
    const root = makeTempDir('webgal-hir-case-');
    const gameDir = path.join(root, 'game');
    const hirDir = path.join(root, 'hir');
    fs.mkdirSync(path.join(gameDir, 'background'), { recursive: true });
    fs.mkdirSync(hirDir, { recursive: true });

    fs.writeFileSync(path.join(gameDir, 'config.txt'), 'Game_name:CaseTest;\n', 'utf-8');
    fs.writeFileSync(path.join(gameDir, 'background', 'bg01.webp'), 'fake');

    const badScene: HIRScene = {
      sceneId: 'start',
      sceneName: 'start.ks',
      sceneUrl: './game/scene/start.txt',
      filePath: 'krkr/start.ks',
      macros: [],
      consts: {},
      contracts: { subScenes: [], assets: [] },
      body: [
        {
          kind: 'cmd',
          cmdName: 'changeBg',
          content: './game/background/BG01.webp',
          args: {},
          spanStack: [{ file: 'krkr/start.ks', line: 5 }],
        },
      ],
    };

    fs.writeFileSync(path.join(hirDir, 'start.hir.json'), JSON.stringify(badScene), 'utf-8');
    const res = compileProject({
      gameDir,
      hirDir,
      entryScene: 'start',
      cacheFilePath: path.join(root, 'asset-cache.json'),
    });

    expect(res.errors.some((e) => e.code === 'E_ASSET_CASE_MISMATCH')).toBe(true);
  });

  it('auto-applies InstrFlags.AUTO_NEXT to built-in non-blocking commands unless next is explicitly false', () => {
    const root = makeTempDir('webgal-hir-autonext-');
    const gameDir = path.join(root, 'game');
    const hirDir = path.join(root, 'hir');
    fs.mkdirSync(path.join(gameDir, 'bgm'), { recursive: true });
    fs.mkdirSync(path.join(gameDir, 'se'), { recursive: true });
    fs.mkdirSync(hirDir, { recursive: true });

    fs.writeFileSync(path.join(gameDir, 'config.txt'), 'Game_name:AutoNextTest;\n', 'utf-8');
    fs.writeFileSync(path.join(gameDir, 'bgm', 'theme.ogg'), 'fake');
    fs.writeFileSync(path.join(gameDir, 'se', 'hit.ogg'), 'fake');

    const scene: HIRScene = {
      sceneId: 'start',
      sceneName: 'start.ks',
      sceneUrl: './game/scene/start.txt',
      filePath: 'krkr/start.ks',
      macros: [],
      consts: {},
      contracts: { subScenes: [], assets: [] },
      body: [
        { kind: 'cmd', cmdName: 'miniAvatar', content: 'none', args: {}, spanStack: [{ file: 's', line: 1 }] },
        { kind: 'cmd', cmdName: 'filmMode', content: 'none', args: {}, spanStack: [{ file: 's', line: 2 }] },
        { kind: 'cmd', cmdName: 'pixiInit', content: '', args: {}, spanStack: [{ file: 's', line: 3 }] },
        { kind: 'cmd', cmdName: 'bgm', content: './game/bgm/theme.ogg', args: {}, spanStack: [{ file: 's', line: 4 }] },
        { kind: 'cmd', cmdName: 'playEffect', content: './game/se/hit.ogg', args: { channel: 'se_0' }, spanStack: [{ file: 's', line: 5 }] },
        { kind: 'cmd', cmdName: 'playEffect', content: './game/se/hit.ogg', args: { channel: 'se_1' }, next: false, spanStack: [{ file: 's', line: 6 }] },
        { kind: 'cmd', cmdName: 'say', content: 'hi', args: {}, spanStack: [{ file: 's', line: 7 }] },
      ],
    };

    fs.writeFileSync(path.join(hirDir, 'start.hir.json'), JSON.stringify(scene), 'utf-8');
    const res = compileProject({
      gameDir,
      hirDir,
      entryScene: 'start',
      cacheFilePath: path.join(root, 'asset-cache.json'),
    });

    expect(res.errors).toEqual([]);
    const artifact = res.scenes.get('start')!;
    const decoded = decodeCompiledScene(JSON.parse(artifact.irJson), []);
    for (let i = 0; i <= 4; i++) {
      expect((decoded.instructions[i].flags & InstrFlags.AUTO_NEXT) !== 0).toBe(true);
    }
    // Explicit next: false overrides built-in default
    expect((decoded.instructions[5].flags & InstrFlags.AUTO_NEXT) !== 0).toBe(false);
    // say stays blocking unless next: true
    expect((decoded.instructions[6].flags & InstrFlags.AUTO_NEXT) !== 0).toBe(false);
  });
});
