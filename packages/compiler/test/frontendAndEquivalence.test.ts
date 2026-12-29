import { expect, test } from 'vitest';
import {
  compileGameConfig,
  parseChooseOptions,
  parseWebGALSceneToHIR,
  compileHIRScenes,
} from '../src/index.js';
import type { WebGALPluginManifest } from '../src/ir/plugin.js';

test('parses control flow, macros, @macro shorthand, moveFigure, beginTrans/commitTrans/trans, and playEffect se/', () => {
  const script = [
    '; @subscenes: ch2.txt, ch3.txt',
    '; @assets: bg_*.webp',
    '; @checkpoint: intro_cp',
    'label: start_lbl ;',
    'moveFigure -id=m -x=200 -y=50 -duration=300;',
    'beginTrans;',
    'commitTrans;',
    'playEffect:se/door.ogg;',
    'playEffect:hit.ogg;',
    'setVar:tmp=123 -temp;',
    'setVar:RATE=10 -const;',
    'waitPerform:moveAnim -canSkip=true;',
    'if:a==1;',
    '  Alice:branch1;',
    'elseif:a==2;',
    '  Alice:branch2;',
    'else;',
    '  Alice:branch3;',
    'endif;',
    'jumpLabel: start_lbl ;',
  ].join('\n');

  const { scene, diagnostics } = parseWebGALSceneToHIR(script, 'test.txt', './game/scene/test.txt', 'scene/test.txt');
  expect(diagnostics).toEqual([]);
  expect(scene.contracts.subScenes).toEqual(['ch2.txt', 'ch3.txt']);
  expect(scene.contracts.assets).toEqual(['bg_*.webp']);
  expect(scene.consts.RATE).toBe(10);

  const labelNode = scene.body.find((n) => n.kind === 'label');
  expect(labelNode).toMatchObject({ kind: 'label', name: 'start_lbl', checkpointId: 'intro_cp' });

  const jumpNode = scene.body.find((n) => n.kind === 'jumpLabel');
  expect(jumpNode).toMatchObject({ kind: 'jumpLabel', target: 'start_lbl' });

  const tempVar = scene.body.find((n) => n.kind === 'setVar' && n.key === 'tmp');
  expect(tempVar).toMatchObject({ kind: 'setVar', key: 'tmp', scope: 'temp' });

  const waitNode = scene.body.find((n) => n.kind === 'waitPerform');
  expect(waitNode).toMatchObject({ kind: 'waitPerform', target: 'moveAnim', canSkip: true });

  const commitTrans = scene.body.find((n) => n.kind === 'cmd' && n.commandRaw === 'commitTrans');
  expect(commitTrans).toMatchObject({ kind: 'cmd', cmdName: 'trans' });

  const seEffects = scene.body.filter((n) => n.kind === 'cmd' && n.cmdName === 'playEffect');
  expect(seEffects[0]).toMatchObject({ content: './game/se/door.ogg' });
  expect(seEffects[1]).toMatchObject({ content: './game/vocal/hit.ogg' });

  const ifNode = scene.body.find((n) => n.kind === 'if');
  expect(ifNode?.kind).toBe('if');
  if (ifNode?.kind === 'if') {
    expect(ifNode.elseIfBranches).toHaveLength(1);
    expect(ifNode.elseBody).toHaveLength(1);
  }
});

test('reports unclosed blocks and unmatched keywords', () => {
  const script = ['if:a==1;', '  Alice:oops;', 'endWhile;', 'while:x>0;'].join('\n');
  const { diagnostics } = parseWebGALSceneToHIR(script, 'bad.txt', './game/scene/bad.txt', 'scene/bad.txt');
  const codes = diagnostics.map((d) => d.code);
  expect(codes).toContain('E_UNMATCHED_ENDWHILE');
  expect(codes).toContain('E_UNCLOSED_WHILE');
  expect(codes).toContain('E_UNCLOSED_IF');
});

test('parses conditional choose options `(show)[enable]->label:target`', () => {
  const opts = parseChooseOptions('(score>1)[hasKey==true]->Open door:door_open|Talk:next.txt');
  expect(opts).toEqual([
    {
      label: 'Open door',
      target: 'door_open',
      jumpToScene: false,
      visibleWhen: 'score>1',
      enabledWhen: 'hasKey==true',
    },
    {
      label: 'Talk',
      target: 'next.txt',
      jumpToScene: true,
    },
  ]);
});

test('plugin manifest registers custom command with autoNext & blockingInput flags', () => {
  const manifest: WebGALPluginManifest = {
    name: 'test-hotspot',
    commands: {
      openMap: { blockingInput: true, autoNext: false, argSchema: { mapId: 'string' } },
      ping: { autoNext: true },
    },
  };
  const { scene, diagnostics } = parseWebGALSceneToHIR(
    'openMap:town -mapId=capital;\nping;',
    'map.txt',
    './game/scene/map.txt',
    'scene/map.txt',
    { manifests: [manifest] },
  );
  expect(diagnostics).toEqual([]);
  const openMap = scene.body.find((n) => n.kind === 'cmd' && n.cmdName === 'openMap');
  expect(openMap).toMatchObject({ kind: 'cmd', blockingInput: true, isPluginCommand: true });
});

test('external H-IR frontend compiles directly without .txt roundtrip', () => {
  const res = compileHIRScenes([
    {
      sceneId: 'ext_kag',
      sceneName: 'ext_kag',
      sceneUrl: './game/scene/ext_kag.txt',
      filePath: 'kag/scene1.ks',
      consts: { BASE: 10 },
      contracts: { subScenes: [], assets: [] },
      macros: [],
      body: [
        {
          kind: 'setVar',
          key: 'score',
          valueExpr: 'BASE + 5',
          scope: 'stage',
          spanStack: [{ file: 'kag/scene1.ks', line: 1 }],
        },
        {
          kind: 'cmd',
          cmdName: 'say',
          content: 'Hello from H-IR',
          args: { speaker: 'Hero' },
          spanStack: [{ file: 'kag/scene1.ks', line: 2 }],
        },
      ],
    },
  ]);
  expect(res.diagnostics).toEqual([]);
  expect(res.lowered).toHaveLength(1);
  // BASE + 5 folded to constant 15 => 0 runtime exprs needed!
  expect(res.lowered[0].exprCodes).toHaveLength(0);
  expect(res.lowered[0].instructions[0].staticArgs?.value).toBe(15);
});

test('compileGameConfig compiles config.txt into typed items and map', () => {
  const cfg = compileGameConfig('Game_name:Demo;\nEnable_flowchart:true;\nRatio:1.5;\nMacro_files:a.txt|b.txt;');
  expect(cfg.map.Game_name).toBe('Demo');
  expect(cfg.map.Enable_flowchart).toBe(true);
  expect(cfg.map.Ratio).toBe(1.5);
  expect(cfg.map.Macro_files).toBe('a.txt|b.txt');
});
