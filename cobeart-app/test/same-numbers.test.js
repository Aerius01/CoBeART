// The comparison of long arrays of numbers that the Glade tests use.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { assertSameNumbers } = require('./helpers/same-numbers');

const failsWith = (actual, expected, message) => assert.throws(
  () => assertSameNumbers(actual, expected, 'light map'), { name: 'AssertionError', message });

test('equal arrays pass, and NaN equals NaN', () => {
  assertSameNumbers([1, NaN, 3], [1, NaN, 3]);
  assertSameNumbers(Int32Array.of(1, 2), Int32Array.of(1, 2));
});

test('a difference is told by its place, the lengths or the types', () => {
  failsWith([1, 2, 3, 4], [1, 5, 3, 6], 'light map: 2 of 4 differ, first at index 1: 2 and 5');
  failsWith([1, 2], [1, 2, 3], 'light map: lengths 2 and 3');
  failsWith(Int32Array.of(1), Float32Array.of(1), 'light map: types Int32Array and Float32Array');
  failsWith([NaN], [0], 'light map: 1 of 1 differ, first at index 0: NaN and 0');
});

test('long arrays that differ everywhere fail at once', { timeout: 1000 }, () => {
  const started = performance.now();
  failsWith(new Int32Array(200_000), new Int32Array(200_000).fill(1), /200000 of 200000 differ, first at index 0/);
  assert.ok(performance.now() - started < 1000);
});
