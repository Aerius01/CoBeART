// A stand-in for a WebGL2 context that records the calls made on it: Node has no WebGL.

/**
 * Constants are their own names, a uniform's location is its name, and a query answers the viewport, that of `limits`
 * or else a large number.
 *
 * @param {unknown[][]} calls gets each call as [name, ...arguments]
 * @param {{viewport?: number[], limits?: Record<string, number>}} [options]
 * @returns {object} a context that accepts every call
 */
function fakeGl(calls, { viewport = [0, 0, 64, 64], limits = {} } = {}) {
  return new Proxy({}, {
    get: (_, name) => (/^[A-Z0-9_]+$/.test(name) ? name : (...args) => {
      calls.push([name, ...args]);
      if (name === 'getUniformLocation') return args[1];
      if (name !== 'getParameter') return {};
      return args[0] === 'VIEWPORT' ? viewport : limits[args[0]] ?? 1 << 16;
    }),
  });
}

module.exports = { fakeGl };
