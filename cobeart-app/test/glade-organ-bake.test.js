// Leaf bake and texture manifest checks, stage lookup and stage texture (public/worlds/glade/render/organ/leaf-bake.mjs).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const GLADE = path.join(__dirname, '../public/worlds/glade');
const load = () => import('../public/worlds/glade/render/organ/leaf-bake.mjs');

/** @param {string} name */
async function bake(name) {
  const { parseVat } = await import('../public/worlds/glade/render/vat.mjs');
  const bytes = readFileSync(path.join(GLADE, 'assets/organs', name));
  return parseVat(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
}

const manifest = () => JSON.parse(readFileSync(path.join(GLADE, 'assets/organs/grass_leaf/variants.json'), 'utf8'));

test('the committed bake passes the check and gives the shader parameters', async () => {
  const { checkLeafVat, leafParams } = await load();
  const vat = await bake('grass_leaf.vat.glb');
  checkLeafVat(vat);
  assert.equal(vat.vertexCount, 40);
  const params = leafParams(vat);
  assert.equal(params.collarBend, 0.15);
  assert.ok(Math.abs(params.stemHeight - 0.08) < 1e-6);
  assert.ok(Math.abs(params.vCollar - 0.08 / 0.28) < 1e-9);
  assert.equal(params.decline.DECLINE_RESIDUAL, 0.7);
});

test('a wrong species, version, block or parameter is named', async () => {
  const { checkLeafVat, leafParams } = await load();
  const vat = await bake('grass_leaf.vat.glb');
  assert.throws(() => checkLeafVat({ ...vat, species: 'grass' }), /species is "grass"/);
  assert.throws(() => checkLeafVat({ ...vat, speciesVersion: 2 }), /species_version is 2/);
  assert.throws(() => checkLeafVat({ ...vat, organCount: 3 }), /organ_count is 3/);
  const blocks = new Map(vat.blocks);
  blocks.delete('blade_length');
  assert.throws(() => checkLeafVat({ ...vat, blocks }), /block 'blade_length' is missing/);
  blocks.set('blade_length', vat.blocks.get('position'));
  assert.throws(() => checkLeafVat({ ...vat, blocks }), /block 'blade_length' is vertex/);
  assert.throws(() => leafParams({ ...vat, speciesParams: { ...vat.speciesParams, v_collar: 0 } }), /v_collar/);
  assert.throws(() => leafParams({ ...vat, speciesParams: { ...vat.speciesParams, params: {} } }),
    /DECLINE_RESIDUAL/);
});

test('leafStagePair, the JavaScript reference of the shader lookup, blends the two stages around an age', async () => {
  const { leafStagePair, stageLookup } = await load();
  const vat = await bake('grass_leaf.vat.glb');
  const lookup = stageLookup(vat.stageTimes);
  assert.deepEqual(lookup, { first: 0, perStage: 4, last: 28 });
  for (let age = -0.5; age <= 8; age += 0.0625) {
    const { i0, i1, w } = leafStagePair(lookup, age);
    assert.equal(i1, Math.min(i0 + 1, 28), `age ${age}`);
    assert.ok(w >= 0 && w < 1, `age ${age}`);
    const blended = vat.stageTimes[i0] + w * (vat.stageTimes[i1] - vat.stageTimes[i0]);
    assert.ok(Math.abs(blended - Math.min(Math.max(age, 0), 7)) < 1e-9, `age ${age}`);
  }
  assert.deepEqual(leafStagePair(lookup, 100), { i0: 28, i1: 28, w: 0 });
});

test('unevenly spaced stages are rejected', async () => {
  const { stageLookup } = await load();
  assert.throws(() => stageLookup([0, 1, 3]), /evenly spaced; stage 1 is 1/);
  assert.throws(() => stageLookup([0]), /at least 2 stages/);
});

test('the stage texture holds collar and arch, direction and sheath length, blade length', async () => {
  const { packLeafStages } = await load();
  const vat = await bake('grass_leaf.vat.glb');
  const data = packLeafStages(vat);
  const n = vat.stageTimes.length;
  const raw = (name) => vat.blocks.get(name).raw;
  const k = 17;
  assert.equal(data.length, n * 3 * 4);
  assert.deepEqual([...data.subarray(4 * k, 4 * k + 4)],
    [raw('collar')[3 * k], raw('collar')[3 * k + 1], raw('collar')[3 * k + 2], raw('arch')[k]]);
  assert.deepEqual([...data.subarray(4 * (n + k), 4 * (n + k) + 4)],
    [raw('direction')[3 * k], raw('direction')[3 * k + 1], raw('direction')[3 * k + 2], raw('sheath_length')[k]]);
  assert.equal(data[4 * (2 * n + k)], raw('blade_length')[k]);
});

test('the committed manifest passes and faulty ones are named', async () => {
  const { checkImageSize, checkManifest } = await load();
  const good = manifest();
  const vCollar = 0.08 / 0.28;
  assert.deepEqual(checkManifest(good, vCollar).variants, ['pointed', 'split_tip', 'frayed', 'torn']);
  assert.throws(() => checkManifest({ ...good, size: [128] }, vCollar), /size must be/);
  assert.throws(() => checkManifest({ ...good, variants: [] }, vCollar), /non-empty list/);
  assert.throws(() => checkManifest({ ...good, v_collar: 0.5 }, vCollar), /v_collar is 0.5/);
  checkImageSize('a.png', { width: 128, height: 1024 }, good.size);
  assert.throws(() => checkImageSize('a.png', { width: 64, height: 1024 }, good.size), /a.png is 64 x 1024/);
});

test('vertex texture layout keeps one row per stage when it fits and wraps otherwise', async () => {
  const { vertexTextureLayout, padVertexStages } = await load();
  assert.deepEqual(vertexTextureLayout(8280, 49, 16384), { width: 8280, rowsPerStage: 1 });
  assert.deepEqual(vertexTextureLayout(8280, 49, 8192), { width: 4140, rowsPerStage: 2 });
  assert.deepEqual(vertexTextureLayout(5, 2, 4), { width: 3, rowsPerStage: 2 });
  assert.throws(() => vertexTextureLayout(5, 3, 4), /MAX_TEXTURE_SIZE 4/);
  const raw = new Uint16Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); // 5 vertices x 2 stages, 1 value each
  assert.equal(padVertexStages(raw, 5, 2, 1, { width: 5, rowsPerStage: 1 }), raw);
  assert.deepEqual(Array.from(padVertexStages(raw, 5, 2, 1, { width: 3, rowsPerStage: 2 })),
    [1, 2, 3, 4, 5, 0, 6, 7, 8, 9, 10, 0]);
});

test('checkVariants accepts the same list and names both files and lists otherwise', async () => {
  const { checkVariants } = await load();
  checkVariants(['a', 'b'], ['a', 'b']);
  for (const textures of [['b', 'a'], ['a'], ['a', 'b', 'c']]) {
    assert.throws(() => checkVariants(['a', 'b'], textures), (err) =>
      err.message.includes('species/grass.mjs') && err.message.includes('["a","b"]') &&
      err.message.includes('variants.json') && err.message.includes(JSON.stringify(textures)));
  }
});
