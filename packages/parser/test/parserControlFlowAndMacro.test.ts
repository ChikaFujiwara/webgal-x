import SceneParser from '../src/index';
import { ADD_NEXT_ARG_LIST, SCRIPT_CONFIG } from '../src/config/scriptConfig';
import { commandType } from '../src/interface/sceneInterface';
import { fileType } from '../src/interface/assets';
import { expect, test } from 'vitest';

const createParser = () =>
  new SceneParser(
    undefined,
    (fileName, assetType) => {
      switch (assetType) {
        case fileType.background:
          return `./game/background/${fileName}`;
        case fileType.figure:
          return `./game/figure/${fileName}`;
        case fileType.vocal:
          return `./game/vocal/${fileName}`;
        case fileType.bgm:
          return `./game/bgm/${fileName}`;
        case fileType.video:
          return `./game/video/${fileName}`;
        case fileType.scene:
          return `./game/scene/${fileName}`;
        default:
          return fileName;
      }
    },
    ADD_NEXT_ARG_LIST,
    SCRIPT_CONFIG,
  );

test('if / elseif / else / endif nested block linking preserves line count', () => {
  const script = [
    'if:a==1;',          // 0
    '  if:b==2;',        // 1
    '    Alice:inner;',  // 2
    '  else;',           // 3
    '    Alice:inner2;', // 4
    '  endif;',          // 5
    'elseif:a==2;',      // 6
    '  Alice:mid;',      // 7
    'else;',             // 8
    '  Alice:other;',    // 9
    'endif;',            // 10
    'Alice:after;',      // 11
  ].join('\n');

  const parser = createParser();
  const res = parser.parse(script, 'cf', './game/scene/cf.txt');
  expect(res.sentenceList.length).toBe(12);

  // Outer if/elseif/else/endif
  expect(res.sentenceList[0].command).toBe(commandType.if);
  expect(res.sentenceList[0].branchNext).toBe(6);
  expect(res.sentenceList[0].blockEnd).toBe(10);
  expect(res.sentenceList[6].command).toBe(commandType.elseif);
  expect(res.sentenceList[6].branchNext).toBe(8);
  expect(res.sentenceList[6].blockEnd).toBe(10);
  expect(res.sentenceList[8].command).toBe(commandType.else);
  expect(res.sentenceList[8].branchNext).toBe(10);
  expect(res.sentenceList[8].blockEnd).toBe(10);
  expect(res.sentenceList[10].command).toBe(commandType.endif);

  // Inner if/else/endif
  expect(res.sentenceList[1].command).toBe(commandType.if);
  expect(res.sentenceList[1].branchNext).toBe(3);
  expect(res.sentenceList[1].blockEnd).toBe(5);
  expect(res.sentenceList[3].command).toBe(commandType.else);
  expect(res.sentenceList[3].branchNext).toBe(5);
  expect(res.sentenceList[3].blockEnd).toBe(5);

  // Normal sentence must NOT carry control-flow properties
  expect('blockEnd' in res.sentenceList[11]).toBe(false);
  expect('branchNext' in res.sentenceList[11]).toBe(false);
  expect('jumpTarget' in res.sentenceList[11]).toBe(false);
});

test('while / endWhile block linking', () => {
  const script = [
    'setVar:i=0;',       // 0
    'while:i < 3;',      // 1
    '  setVar:i=i+1;',   // 2
    'endWhile;',         // 3
    'Alice:done;',       // 4
  ].join('\n');

  const res = createParser().parse(script, 'loop', './game/scene/loop.txt');
  expect(res.sentenceList[1].command).toBe(commandType.while);
  expect(res.sentenceList[1].blockEnd).toBe(3);
  expect(res.sentenceList[3].command).toBe(commandType.endWhile);
  expect(res.sentenceList[3].jumpTarget).toBe(1);
});

test('macro / endMacro and @macroName shorthand parsing', () => {
  const script = [
    'macro:showChar -dur=200;',            // 0
    '  changeFigure:{content} -id=m;',     // 1
    'endMacro;',                           // 2
    '@showChar:hero.webp -id=l -dur=400;', // 3
    '@shake -dur=300;',                    // 4
    '@resetStage;',                        // 5
    'callMacro:showChar -content=a.webp;', // 6
  ].join('\n');

  const res = createParser().parse(script, 'macros', './game/scene/macros.txt');
  expect(res.sentenceList[0].command).toBe(commandType.macro);
  expect(res.sentenceList[0].content).toBe('showChar');
  expect(res.sentenceList[0].blockEnd).toBe(2);
  expect(res.sentenceList[2].command).toBe(commandType.endMacro);

  // @showChar:hero.webp -id=l -dur=400;
  expect(res.sentenceList[3].command).toBe(commandType.callMacro);
  expect(res.sentenceList[3].commandRaw).toBe('@showChar');
  expect(res.sentenceList[3].content).toBe('showChar');
  expect(res.sentenceList[3].args).toEqual([
    { key: 'content', value: 'hero.webp' },
    { key: 'id', value: 'l' },
    { key: 'dur', value: 400 },
  ]);

  // @shake -dur=300;
  expect(res.sentenceList[4].command).toBe(commandType.callMacro);
  expect(res.sentenceList[4].content).toBe('shake');
  expect(res.sentenceList[4].args).toEqual([{ key: 'dur', value: 300 }]);

  // @resetStage;
  expect(res.sentenceList[5].command).toBe(commandType.callMacro);
  expect(res.sentenceList[5].content).toBe('resetStage');
  expect(res.sentenceList[5].args).toEqual([]);

  // callMacro:showChar -content=a.webp;
  expect(res.sentenceList[6].command).toBe(commandType.callMacro);
  expect(res.sentenceList[6].content).toBe('showChar');
  expect(res.sentenceList[6].args).toEqual([{ key: 'content', value: 'a.webp' }]);
});

test('moveFigure, beginTrans, trans with and without colons', () => {
  const script = [
    'moveFigure -id=m -x=200 -y=50 -duration=300;',
    'beginTrans;',
    'trans -duration=600 -mask=wipe.png;',
    'trans: -duration=400;',
    'Hello - world;',
  ].join('\n');

  const res = createParser().parse(script, 'stage', './game/scene/stage.txt');
  expect(res.sentenceList[0].command).toBe(commandType.moveFigure);
  expect(res.sentenceList[0].args).toContainEqual({ key: 'id', value: 'm' });
  expect(res.sentenceList[0].args).toContainEqual({ key: 'x', value: 200 });
  expect(res.sentenceList[0].args).toContainEqual({ key: 'y', value: 50 });
  expect(res.sentenceList[1].command).toBe(commandType.beginTrans);
  expect(res.sentenceList[2].command).toBe(commandType.trans);
  expect(res.sentenceList[2].args).toContainEqual({ key: 'duration', value: 600 });
  expect(res.sentenceList[2].args).toContainEqual({ key: 'mask', value: 'wipe.png' });
  expect(res.sentenceList[3].command).toBe(commandType.trans);
  expect(res.sentenceList[3].args).toContainEqual({ key: 'duration', value: 400 });
  // Normal dialog containing " - " must still parse as say
  expect(res.sentenceList[4].command).toBe(commandType.say);
});

test('playEffect routes se/ prefix to ./game/se/ and preserves vocal default', () => {
  const script = [
    'playEffect:se/door.ogg;',
    'playEffect:hit.ogg;',
  ].join('\n');

  const res = createParser().parse(script, 'audio', './game/scene/audio.txt');
  expect(res.sentenceList[0].content).toBe('./game/se/door.ogg');
  expect(res.sentenceList[1].content).toBe('./game/vocal/hit.ogg');
});
