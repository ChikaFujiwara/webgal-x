import { expect, test } from 'vitest';
import {
  evaluateCondition,
  evaluateExpression,
} from '../../webgal/src/Core/util/expressionEvaluator';
import { parseOggLoopPointsFromBuffer } from '../../webgal/src/Core/controller/stage/oggLoopParser';

test('expressionEvaluator arithmetic, ternary, short-circuit, and strings with operators', () => {
  const vars: Record<string, unknown> = {
    a: 2,
    b: 5,
    name: 'A-B+C',
    arr: [10, 20, 30],
    obj: { score: 42 },
    $stage: { bgName: 'bg01.webp' },
  };
  const resolve = (k: string) => {
    if (k === '$stage.bgName') return 'bg01.webp';
    return vars[k];
  };

  expect(evaluateExpression('a + b * 3', resolve)).toBe(17);
  expect(evaluateExpression('(a + b) * 3', resolve)).toBe(21);
  expect(evaluateExpression('-a + +b', resolve)).toBe(3);
  expect(evaluateExpression('b % a', resolve)).toBe(1);
  expect(evaluateExpression("a == 2 ? 'ok' : 'no'", resolve)).toBe('ok');
  expect(evaluateExpression("name == 'A-B+C'", resolve)).toBe(true);
  expect(evaluateExpression('arr[1] + obj.score', resolve)).toBe(62);
  expect(evaluateExpression('$stage.bgName', resolve)).toBe('bg01.webp');
  expect(evaluateCondition('a == 2 && b >= 5', resolve)).toBe(true);
  expect(evaluateCondition('a == 9 && unknownFn()', resolve)).toBe(false);
  expect(evaluateCondition('a == 2 || unknownFn()', resolve)).toBe(true);
  expect(evaluateCondition('!missingVar', resolve)).toBe(true);
  expect(evaluateCondition('missingVar', resolve)).toBe(false);
});

test('expressionEvaluator built-ins and prototype-pollution guards', () => {
  const vars: Record<string, unknown> = { s: '  Hello World  ', list: ['x', 'y'], n: 7 };
  const resolve = (k: string) => vars[k];

  expect(evaluateExpression('floor(3.9)', resolve)).toBe(3);
  expect(evaluateExpression('clamp(15, 0, 10)', resolve)).toBe(10);
  expect(evaluateExpression('len(list)', resolve)).toBe(2);
  expect(evaluateExpression("includes(list, 'y')", resolve)).toBe(true);
  expect(evaluateExpression("upper(trim(s))", resolve)).toBe('HELLO WORLD');
  expect(evaluateExpression("defined('n')", resolve)).toBe(true);
  expect(evaluateExpression("defined('nope')", resolve)).toBe(false);
  const r = evaluateExpression('random(1, 5)', resolve) as number;
  expect(r).toBeGreaterThanOrEqual(1);
  expect(r).toBeLessThanOrEqual(5);

  // Prototype safety
  expect(evaluateExpression('list.__proto__', resolve)).toBeUndefined();
  expect(evaluateExpression('list.constructor', resolve)).toBeUndefined();
  expect(evaluateExpression('list.prototype', resolve)).toBeUndefined();
});

function buildOggPage(payload: Uint8Array): Uint8Array {
  const segs: number[] = [];
  let rem = payload.length;
  while (rem >= 255) {
    segs.push(255);
    rem -= 255;
  }
  segs.push(rem);
  const page = new Uint8Array(27 + segs.length + payload.length);
  page.set([0x4f, 0x67, 0x67, 0x53], 0); // "OggS"
  page[26] = segs.length;
  page.set(segs, 27);
  page.set(payload, 27 + segs.length);
  return page;
}

function writeUint32LE(buf: Uint8Array, offset: number, val: number) {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
  buf[offset + 2] = (val >>> 16) & 0xff;
  buf[offset + 3] = (val >>> 24) & 0xff;
}

function buildCommentPacket(header: Uint8Array, comments: string[]): Uint8Array {
  const enc = new TextEncoder();
  const vendor = enc.encode('test');
  const encoded = comments.map((c) => enc.encode(c));
  const total = header.length + 4 + vendor.length + 4 + encoded.reduce((s, c) => s + 4 + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  out.set(header, pos);
  pos += header.length;
  writeUint32LE(out, pos, vendor.length);
  pos += 4;
  out.set(vendor, pos);
  pos += vendor.length;
  writeUint32LE(out, pos, encoded.length);
  pos += 4;
  for (const c of encoded) {
    writeUint32LE(out, pos, c.length);
    pos += 4;
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

function concatBytes(parts: Uint8Array[]): ArrayBuffer {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const merged = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    merged.set(p, pos);
    pos += p.length;
  }
  return merged.buffer;
}

test('parseOggLoopPointsFromBuffer handles Vorbis, Opus, and non-Ogg input', () => {
  // Vorbis 44100Hz with LOOPSTART + LOOPLENGTH
  const vorbisId = new Uint8Array(30);
  vorbisId[0] = 0x01;
  vorbisId.set(new TextEncoder().encode('vorbis'), 1);
  writeUint32LE(vorbisId, 12, 44100);
  const vorbisComment = buildCommentPacket(
    new Uint8Array([0x03, ...new TextEncoder().encode('vorbis')]),
    ['LOOPSTART=44100', 'LOOPLENGTH=88200'],
  );
  const vorbisBuf = concatBytes([buildOggPage(vorbisId), buildOggPage(vorbisComment)]);
  expect(parseOggLoopPointsFromBuffer(vorbisBuf)).toEqual({ loopStart: 1, loopEnd: 3 });

  // Opus (always 48000Hz) with LOOPSTART + LOOPEND
  const opusId = new Uint8Array(19);
  opusId.set(new TextEncoder().encode('OpusHead'), 0);
  const opusComment = buildCommentPacket(new TextEncoder().encode('OpusTags'), [
    'loopstart=48000',
    'loopend=192000',
  ]);
  const opusBuf = concatBytes([buildOggPage(opusId), buildOggPage(opusComment)]);
  expect(parseOggLoopPointsFromBuffer(opusBuf)).toEqual({ loopStart: 1, loopEnd: 4 });

  // Non-Ogg data
  expect(parseOggLoopPointsFromBuffer(new Uint8Array([1, 2, 3, 4]).buffer)).toBeNull();
});
