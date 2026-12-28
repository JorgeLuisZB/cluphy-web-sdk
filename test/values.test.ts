import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toProperties } from '../src/values.ts';
import type { Properties } from '../src/api.ts';

function convert(values: Properties | undefined): { result: unknown; warnings: string[] } {
  const warnings: string[] = [];
  const logger = { debug: () => undefined, warn: (text: string) => void warnings.push(text), error: () => undefined };
  return { result: JSON.parse(JSON.stringify(toProperties(values, 'properties', logger))), warnings };
}

test('converts what can be sent', () => {
  const values = {
    text: 'a',
    number: 1.5,
    yes: true,
    nothing: null,
    date: new Date('2026-09-16T18:03:58Z'),
    link: new URL('https://x.test/a'),
    list: [1, 'b', null, [2]],
    object: Object.assign(Object.create(null), { a: { b: 1 } }),
    $path: '/a',
  };
  assert.deepEqual(convert(values), {
    result: { ...values, date: '2026-09-16T18:03:58.000Z', link: 'https://x.test/a', object: { a: { b: 1 } } },
    warnings: [],
  });
  assert.deepEqual(convert(undefined), { result: {}, warnings: [] });
});

test('drops what the server would refuse, and says it', () => {
  const { result, warnings } = convert({
    nan: NaN,
    infinite: Infinity,
    big: 1n,
    symbol: Symbol('a'),
    call: () => 1,
    map: new Map(),
    invalid: new Date('x'),
    $mine: 1,
    '': 1,
    ['k'.repeat(256)]: 1,
    'a\0b': 1,
    list: [1, NaN, undefined, 2],
    inside: { ok: 1, '': 2 },
  });
  assert.deepEqual(result, { list: [1, 2], inside: { ok: 1 } });
  assert.equal(warnings.length, 13);
});

test('a property without value is not sent, without a warning', () => {
  assert.deepEqual(convert({ plan: undefined }), { result: {}, warnings: [] });
});

test('allows three levels and no more', () => {
  assert.deepEqual(convert({ a: { b: { c: 1 } } }), { result: { a: { b: { c: 1 } } }, warnings: [] });
  assert.deepEqual(convert({ a: { b: [{ c: 1 }] } }), { result: { a: { b: [{ c: 1 }] } }, warnings: [] });
  const { result, warnings } = convert({ a: { b: { c: { d: {} }, e: [[1]] } } });
  assert.deepEqual(result, { a: { b: { c: {}, e: [] } } });
  assert.equal(warnings.length, 2);
});

test('an object that contains itself ends', () => {
  const loop: Properties = { a: 1 };
  loop.self = loop;
  assert.deepEqual(convert(loop).result, { a: 1, self: { a: 1, self: { a: 1, self: { a: 1 } } } });
});

test('cuts long texts, never through the middle of an emoji', () => {
  const { result } = convert({ long: 'x'.repeat(9000), emoji: 'x'.repeat(8191) + '😀' }) as {
    result: Record<string, string>;
  };
  assert.deepEqual([result.long!.length, result.emoji], [8192, 'x'.repeat(8191)]);
});

test('at most 255 properties', () => {
  const values = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`k${index}`, index]));
  const { result, warnings } = convert(values);
  assert.equal(Object.keys(result as object).length, 255);
  assert.equal(warnings.length, 1);
});

test('a property called __proto__ is only a property', () => {
  const { result } = convert(JSON.parse('{"__proto__": {"admin": true}, "a": 1}'));
  assert.deepEqual(Object.keys(result as object).sort(), ['__proto__', 'a']);
  assert.equal(({} as Record<string, unknown>).admin, undefined);
});
