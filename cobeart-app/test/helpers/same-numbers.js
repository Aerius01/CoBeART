const { AssertionError } = require('node:assert');

/**
 * Asserts that two arrays of numbers hold the same numbers in the same type of array. A failing `deepEqual` of long
 * arrays builds a line diff whose memory grows with the square of their length, so the error here holds neither array.
 * @param {ArrayLike<number>} actual
 * @param {ArrayLike<number>} expected
 * @param {string} [message]
 * @returns {void}
 */
function assertSameNumbers(actual, expected, message = 'the numbers differ') {
  const fail = (difference) => {
    throw new AssertionError({ message: `${message}: ${difference}`, stackStartFn: assertSameNumbers });
  };
  if (actual.constructor !== expected.constructor) {
    fail(`types ${actual.constructor.name} and ${expected.constructor.name}`);
  }
  if (actual.length !== expected.length) fail(`lengths ${actual.length} and ${expected.length}`);
  let count = 0;
  let first = -1;
  for (let i = 0; i < actual.length; i++) {
    if (Object.is(actual[i], expected[i])) continue;
    if (count++ === 0) first = i;
  }
  if (count > 0) {
    fail(`${count} of ${actual.length} differ, first at index ${first}: ${actual[first]} and ${expected[first]}`);
  }
}

module.exports = { assertSameNumbers };
