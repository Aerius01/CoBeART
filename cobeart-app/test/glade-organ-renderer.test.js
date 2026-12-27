// The GL calls of public/worlds/glade/render/organ/leaf-renderer.mjs, recorded by a stand-in context: Node has no
// WebGL.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const ORGANS = path.join(__dirname, '../public/worlds/glade/assets/organs');

/**
 * A context that accepts every call and records it in `calls` as [name, ...arguments]. Constants are their own names,
 * queries answer a large number, or that of `limits`; a uniform's location is its name.
 */
function fakeGl(calls, limits = {}) {
  return new Proxy({}, {
    get: (_, name) => (/^[A-Z0-9_]+$/.test(name) ? name : (...args) => {
      calls.push([name, ...args]);
      if (name === 'getUniformLocation') return args[1];
      return name === 'getParameter' ? limits[args[0]] ?? 1 << 16 : {};
    }),
  });
}

/** A leaf renderer of the committed bake on a context that records its calls in `calls`. */
async function createRecorded(calls, { stages = ['healthy', 'withered'], limits } = {}) {
  const { parseVat } = await import('../public/worlds/glade/render/vat.mjs');
  const { createLeafRenderer } = await import('../public/worlds/glade/render/organ/leaf-renderer.mjs');
  const bytes = readFileSync(path.join(ORGANS, 'grass_leaf.vat.glb'));
  const vat = parseVat(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
  const { variants } = JSON.parse(readFileSync(path.join(ORGANS, 'grass_leaf/variants.json'), 'utf8'));
  return createLeafRenderer(fakeGl(calls, limits), vat, { variants, stages, size: [1, 1], images: [] });
}

test('the texture has a layer per variant and stage, and too many of them are refused', async () => {
  const stages = ['healthy', 'yellow', 'withered'];
  const calls = [];
  await createRecorded(calls, { stages });
  assert.equal(calls.find(([name]) => name === 'texImage3D')[6], 12);
  assert.deepEqual(calls.find(([name, u]) => name === 'uniform1i' && u === 'u_healthStages').slice(2), [3]);
  const limits = { MAX_ARRAY_TEXTURE_LAYERS: 11 };
  await assert.rejects(createRecorded([], { stages, limits }), /4 variants of 3 stages need 12 texture layers.* 11/);
  await createRecorded([], { limits });
});

test('leaves bend up to the full sheath of their bake unless the draw names a height', async () => {
  const calls = [];
  const renderer = await createRecorded(calls);
  renderer.setPlants({ width: 4, rows: 1, used: 1, plantsPerRow: 1, data: new Float32Array(16) });
  const bendHeight = (uniforms) => {
    calls.length = 0;
    renderer.draw({ flip: [1, 1], ...uniforms });
    return calls.find(([name, u]) => name === 'uniform1f' && u === 'u_bendHeight')[2];
  };
  assert.ok(Math.abs(bendHeight({}) - 0.08) < 1e-6);
  assert.equal(bendHeight({ bendHeight: 0.25 }), 0.25);
});

test('the plant table is uploaded whole when its size is new, then only the texture rows in use', async () => {
  const { createPlantTable } = await import('../public/worlds/glade/render/organ/leaf-layout.mjs');
  const calls = [];
  const renderer = await createRecorded(calls);
  // Two plants per texture row.
  const show = (table) => {
    calls.length = 0;
    renderer.setPlants(table);
    return calls.filter(([name]) => /^tex(Sub)?Image2D$/.test(name))
      .map((call) => (call[0] === 'texImage2D' ? ['whole', call[5]] : ['rows', call[6]]));
  };
  const table = createPlantTable(8, 6);
  assert.deepEqual([table.plantsPerRow, table.rows, table.used], [2, 4, 8]);
  assert.deepEqual(show({ ...table, used: 1 }), [['whole', 4]]);
  for (const [used, rows] of [[0, 0], [1, 1], [2, 1], [3, 2], [8, 4]]) {
    assert.deepEqual(show({ ...table, used }), [['rows', rows]], `${used} plants`);
  }
  const grown = createPlantTable(16, 8);
  assert.deepEqual(show({ ...grown, used: 9 }), [['whole', 8]]);
  assert.deepEqual(show({ ...grown, used: 9 }), [['rows', 5]]);
});

test('a group emptied of its leaves uploads and draws nothing, and a group uploads once per version', async () => {
  const { LEAF_FLOATS } = await import('../public/worlds/glade/render/organ/leaf-layout.mjs');
  const calls = [];
  const renderer = await createRecorded(calls);
  renderer.setPlants({ width: 4, rows: 1, used: 1, plantsPerRow: 1, data: new Float32Array(16) });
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
