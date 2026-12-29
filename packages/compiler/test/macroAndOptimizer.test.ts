import { expect, test } from 'vitest';
import {
  decodeCompiledScene,
  OpCode,
  parseWebGALSceneToHIR,
  resolveAnchorToPc,
  runMacroPass,
  lowerHIRScene,
} from '../src/index.js';
import type { WebGALPluginManifest } from '../src/ir/plugin.js';

test('Track 1: inline macro expansion handles defaults, %arg|default, * inheritance, hygiene, and sourceMap stack', () => {
  const script = [
    'macro:inner -lbl=work;',
    '  setVar:tmp=1 -local;',
    '  label:local_lbl;',
    '  Alice:%msg|hi -id=%id|default_id;',
    '  jumpLabel:local_lbl -when=tmp==0;',
    'endMacro;',
    'macro:outer -msg=hello;',
    '  setVar:tmp=2 -local;',
    '  label:local_lbl;',
    '  @inner -* -id=hero;',
    '  jumpLabel:local_lbl -when=tmp==0;',
    'endMacro;',
    '@outer -msg=welcome;',
  ].join('\n');

  const { scene } = parseWebGALSceneToHIR(script, 'hyg.txt', './game/scene/hyg.txt', 'scene/hyg.txt');
  const macroRes = runMacroPass([scene]);
  expect(macroRes.diagnostics).toEqual([]);
  expect(macroRes.subroutineMacros.size).toBe(0);

  const lowered = lowerHIRScene(macroRes.scenes[0], { dev: true });
  // Ensure inner and outer hygienic local vars were renamed distinctly (no shadowing)
  const localKeys = lowered.instructions
    .filter((i) => i.op === OpCode.SET_VAR && i.varScope === 'local')
    .map((i) => i.varKey);
  expect(localKeys).toHaveLength(2);
  expect(localKeys[0]).not.toBe(localKeys[1]);

  // Ensure inner and outer hygienic labels were renamed distinctly
  const labelNames = Object.keys(lowered.sceneJson.labelMap);
  expect(labelNames).toHaveLength(2);
  expect(labelNames[0]).not.toBe(labelNames[1]);

  // Check %arg|default and * inheritance resolved into say content
  const sayInstr = lowered.instructions.find((i) => i.cmdName === 'say');
  expect(sayInstr?.staticArgs?.content).toBe('welcome');
  expect(sayInstr?.staticArgs?.id).toBe('hero');

  // Dev sourceMap should record macro expansion stack
  const sayPc = lowered.instructions.findIndex((i) => i.cmdName === 'say');
  const stack = lowered.sourceMap?.mappings[sayPc] ?? [];
  expect(stack.length).toBeGreaterThanOrEqual(2);
  expect(stack.some((f) => f.macro === 'inner' || f.macro === 'outer')).toBe(true);
});

test('Track 2: recursive and while-containing macros stay CALL_MACRO and propagate literal assets', () => {
  const script = [
    'macro:showLoop -bg=bg.webp;',
    '  changeBg:{bg};',
    '  setVar:i=0 -local;',
    '  while:i<1;',
    '    setVar:i=i+1 -local;',
    '  endWhile;',
    'endMacro;',
    'macro:rec -n=0;',
    '  @rec -n=1 -when=n<1;',
    'endMacro;',
    '@showLoop -bg=castle.webp;',
    '@rec -n=0;',
  ].join('\n');

  const { scene } = parseWebGALSceneToHIR(script, 'sub.txt', './game/scene/sub.txt', 'scene/sub.txt');
  const macroRes = runMacroPass([scene]);
  expect(macroRes.subroutineMacros.size).toBe(2);

  // Cross-procedural constant propagation captures castle.webp in calling scene's assets
  const propagated = macroRes.propagatedAssetsByScene.get('sub') ?? [];
  expect(propagated.some((a) => a.url === './game/background/castle.webp')).toBe(true);

  const lowered = lowerHIRScene(macroRes.scenes[0], { propagatedAssets: propagated });
  expect(lowered.instructions.some((i) => i.op === OpCode.CALL_MACRO)).toBe(true);
  expect(lowered.sceneJson.assets.some((a) => a.url === './game/background/castle.webp')).toBe(true);
});

test('plugin pureExprFunctions fold at compile time', () => {
  const manifest: WebGALPluginManifest = {
    name: 'avatar-helper',
    pureExprFunctions: {
      doubleVal: (n: number) => n * 2,
    },
  };
  const { scene } = parseWebGALSceneToHIR(
    'setVar:x=doubleVal(21);',
    'fold.txt',
    './game/scene/fold.txt',
    'scene/fold.txt',
    { manifests: [manifest] },
  );
  const lowered = lowerHIRScene(scene, { manifests: [manifest] });
  expect(lowered.exprCodes).toHaveLength(0);
  expect(lowered.instructions[0].staticArgs?.value).toBe(42);
});

test('peephole eliminates jump-to-next and consecutive beginTrans', () => {
  const script = [
    'beginTrans;',
    'beginTrans;',
    'jumpLabel:next_line;',
    'label:next_line;',
    'Alice:hello;',
  ].join('\n');
  const { scene } = parseWebGALSceneToHIR(script, 'peep.txt', './game/scene/peep.txt', 'scene/peep.txt');
  const lowered = lowerHIRScene(scene);
  expect(lowered.instructions.filter((i) => i.cmdName === 'beginTrans')).toHaveLength(1);
  expect(lowered.instructions.filter((i) => i.op === OpCode.JUMP_STATIC)).toHaveLength(0);
});

test('stable persistence anchor (`sayOrdinal` / `checkpointId`) survives macro edits', () => {
  const v1 = [
    'macro:greet;',
    '  Alice:hi;',
    'endMacro;',
    'label:ch1;',
    '@greet;',
    '; @checkpoint: important_line',
    'Bob:target line;',
  ].join('\n');

  // Modified macro body inserts extra non-say instructions before target line (shifting PC!)
  const v2 = [
    'macro:greet;',
    '  setVar:a=1;',
    '  setVar:b=2;',
    '  Alice:hi;',
    'endMacro;',
    'label:ch1;',
    '@greet;',
    '; @checkpoint: important_line',
    'Bob:target line;',
  ].join('\n');

  const compile = (src: string) => {
    const { scene } = parseWebGALSceneToHIR(src, 'ch1.txt', './game/scene/ch1.txt', 'scene/ch1.txt');
    const m = runMacroPass([scene]);
    const l = lowerHIRScene(m.scenes[0]);
    return decodeCompiledScene(l.sceneJson, []);
  };

  const s1 = compile(v1);
  const s2 = compile(v2);

  const pc1 = s1.instructions.findIndex((i) => i.staticArgs?.content === 'target line');
  const pc2 = s2.instructions.findIndex((i) => i.staticArgs?.content === 'target line');
  expect(pc2).toBeGreaterThan(pc1);

  const targetInstr = s1.instructions[pc1];
  expect(
    resolveAnchorToPc(s2, {
      sceneId: 'ch1',
      checkpointId: targetInstr.checkpointId,
    }),
  ).toBe(pc2);
  expect(
    resolveAnchorToPc(s2, {
      sceneId: 'ch1',
      label: targetInstr.nearestLabel,
      sayOrdinal: targetInstr.sayOrdinal,
    }),
  ).toBe(pc2);
});
