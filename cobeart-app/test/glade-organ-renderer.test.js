// The GL calls of public/worlds/glade/render/organ/leaf-renderer.mjs, recorded by a stand-in context: Node has no
// WebGL.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const ORGANS = path.join(__dirname, '../public/worlds/glade/assets/organs');

/**
 * A context that accepts every call and records it in `calls` as [name, ...arguments]. Constants are their own names,
 * queries answer a large number.
 */
function fakeGl(calls) {
  return new Proxy({}, {
    get: (_, name) => (/^[A-Z0-9_]+$/.test(name) ? name : (...args) => {
      calls.push([name, ...args]);
      return name === 'getParameter' ? 1 << 16 : {};
    }),
  });
}

test('a group emptied of its leaves uploads and draws nothing, and a group uploads once per version', async () => {
  const { parseVat } = await import('../public/worlds/glade/render/vat.mjs');
  const { createLeafRenderer } = await import('../public/worlds/glade/render/organ/leaf-renderer.mjs');
  const { LEAF_FLOATS } = await import('../public/worlds/glade/render/organ/leaf-layout.mjs');
  const bytes = readFileSync(path.join(ORGANS, 'grass_leaf.vat.glb'));
  const vat = parseVat(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  const { variants } = JSON.parse(readFileSync(path.join(ORGANS, 'grass_leaf/variants.json'), 'utf8'));
  const calls = [];
  const renderer = createLeafRenderer(fakeGl(calls), vat, { variants, size: [1, 1], images: [] });
  renderer.setPlants({ width: 4, rows: 1, plantsPerRow: 1, data: new Float32Array(16) });
  const records = new Float32Array(3 * LEAF_FLOATS);
  const show = (leafCount, version) => {
    calls.length = 0;
    renderer.setLeaves([{ records, leafCount, version }]);
    renderer.draw({ flip: [1, 1] });
    return {
      uploads: calls.filter(([name, target]) => name === 'bufferData' && target === 'ARRAY_BUFFER')
        .filter(([, , data]) => data === records).map((call) => call[5]),
      drawn: calls.filter(([name]) => name === 'drawElementsInstanced').map((call) => call[5]),
    };
  };
  assert.deepEqual(show(2, 1), { uploads: [2 * LEAF_FLOATS], drawn: [2] });
  assert.deepEqual(show(0, 2), { uploads: [], drawn: [] });
  assert.deepEqual(show(0, 2), { uploads: [], drawn: [] });
  assert.deepEqual(show(3, 3), { uploads: [3 * LEAF_FLOATS], drawn: [3] });
  assert.deepEqual(show(3, 3), { uploads: [], drawn: [3] });
});
