// The grass's seed head (public/worlds/glade/assets/organs/grass_ear.vat.glb): its bake passes the flower's checks,
// loads without an image, and is drawn by the flower renderer with its own state, which does not leak into later draws.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const RENDER = '../public/worlds/glade/render';
const ORGANS = path.join(__dirname, '../public/worlds/glade/assets/organs');

/** Loads a flower's files from disk; the files it asked for and what it got. */
async function load(t, name) {
  const { loadFlowerAssets } = await import(`${RENDER}/organ/flower-assets.mjs`);
  const { fetch: realFetch, createImageBitmap: realBitmap } = globalThis;
  t.after(() => Object.assign(globalThis, { fetch: realFetch, createImageBitmap: realBitmap }));
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(path.relative(ORGANS, new URL(url).pathname));
    return new Response(readFileSync(new URL(url)));
  };
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
  return { asked, assets: await loadFlowerAssets(pathToFileURL(`${ORGANS}${path.sep}`), name) };
}

/** A context that records its calls; constants are their own names. */
const fakeGl = (calls) => new Proxy({}, {
  get: (_, name) => (/^[A-Z]/.test(name) ? name : (...args) => {
    calls.push([name, ...args]);
    if (name === 'getUniformLocation') return args[1];
    if (name === 'getParameter') return args[0] === 'VIEWPORT' ? [0, 0, 64, 32] : 1 << 16;
    return {};
  }),
});

test('the seed head loads without an image, the stock flower with its petal', async (t) => {
  const ear = await load(t, 'grass_ear');
  assert.deepEqual(ear.asked, ['grass_ear.vat.glb']);
  assert.equal(ear.assets.petal, null);
  const { flowerParams } = await import(`${RENDER}/organ/flower-bake.mjs`);
  assert.deepEqual(flowerParams(ear.assets.vat), { openingStages: 20, colouring: 'seed_head' });
  assert.ok(ear.assets.vat.indices.length / 3 <= 250, `${ear.assets.vat.indices.length / 3} triangles`);
  const stock = await load(t, 'stock_flower');
  assert.deepEqual(stock.asked, ['stock_flower.vat.glb', path.join('stock_flower', 'petal.png')]);
  assert.notEqual(stock.assets.petal, null);
});

test('only the seed head is drawn with alpha to coverage and culling, which are off again after it', async (t) => {
  const { createFlowerRenderer } = await import(`${RENDER}/organ/flower-renderer.mjs`);
  const { createPlantData, createRecordData } = await import(`${RENDER}/organ/plant-data.mjs`);
  const { createGroup } = await import(`${RENDER}/organ/part-groups.mjs`);
  const calls = [];
  const gl = fakeGl(calls);
  const data = createPlantData(gl);
  data.setPlants({ width: 6, rows: 1, used: 1, plantsPerRow: 2, data: new Float32Array(24) });
  const recordData = createRecordData(gl);
  recordData.setGroups([{ ...createGroup(), flowers: new Float32Array(40), flowerCount: 2, version: 1 }]);
  const drawn = async (name) => {
    const renderer = createFlowerRenderer(gl, (await load(t, name)).assets, data, recordData);
    calls.length = 0;
    renderer.draw({ flip: [1, 1], bendHeight: 0.08, shape: {} });
    return calls.slice();
  };
  const ear = await drawn('grass_ear');
  const order = ear.map(([name, ...args]) => `${name} ${args}`);
  const at = ear.findIndex(([name]) => name === 'drawElementsInstanced');
  assert.equal(ear[at][5], 2);
  for (const cap of ['SAMPLE_ALPHA_TO_COVERAGE', 'CULL_FACE']) {
    assert.ok(order.lastIndexOf(`enable ${cap}`) < at && order.includes(`enable ${cap}`), cap);
    assert.ok(order.lastIndexOf(`disable ${cap}`) > at, cap);
  }
  assert.ok(order.lastIndexOf('colorMask true,true,true,true') > at);
  assert.ok(order.includes('uniform2f u_viewport,64,32'));
  const stock = await drawn('stock_flower');
  assert.ok(!stock.some(([name, cap]) => name === 'colorMask' || (name === 'enable' && cap !== 'DEPTH_TEST')));
});
