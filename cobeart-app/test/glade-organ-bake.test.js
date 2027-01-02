// Leaf bake and texture manifest checks, stage lookup and stage texture, and the flower bake's checks
// (public/worlds/glade/render/organ/leaf-bake.mjs and flower-bake.mjs).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const path = require('node:path');

const GLADE = path.join(__dirname, '../public/worlds/glade');
const load = () => import('../public/worlds/glade/render/organ/leaf-bake.mjs');

/** @param {string} name */
async function bake(name) {
  const { parseVat } = await import('../public/worlds/glade/render/vat.mjs');
  const bytes = readFileSync(path.join(GLADE, 'assets/organs', name));
  return parseVat(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
}

const readManifest = () => JSON.parse(readFileSync(path.join(GLADE, 'assets/organs/grass_leaf/variants.json'), 'utf8'));

/** The committed manifest's values with stages of the test's own. */
const manifest = () => ({ ...readManifest(), stages: ['healthy', 'yellow', 'withered'] });

test('the committed bake passes the check and gives the shader parameters', async () => {
  const { checkLeafVat, leafParams } = await load();
  const vat = await bake('grass_leaf.vat.glb');
  checkLeafVat(vat, 'grass_leaf');
  assert.equal(vat.vertexCount, 40);
  const params = leafParams(vat);
  assert.equal(params.collarBend, 0.15);
  assert.ok(Math.abs(params.sheathLength - 0.08) < 1e-6);
  assert.ok(Math.abs(params.vCollar - 0.08 / 0.28) < 1e-9);
  assert.equal(params.decline.DECLINE_RESIDUAL, 0.7);
});

test('a wrong species, version, block or parameter is named', async () => {
  const { checkLeafVat, leafParams } = await load();
  const vat = await bake('grass_leaf.vat.glb');
  const check = (changes) => checkLeafVat({ ...vat, ...changes }, 'grass_leaf');
  assert.throws(() => check({ species: 'grass' }), /species is "grass", expected 'grass_leaf'/);
  assert.throws(() => checkLeafVat(vat, 'stock_leaf'), /species is "grass_leaf", expected 'stock_leaf'/);
  checkLeafVat({ ...vat, species: 'stock_leaf' }, 'stock_leaf');
  assert.throws(() => check({ speciesVersion: 2 }), /species_version is 2/);
  assert.throws(() => check({ organCount: 3 }), /organ_count is 3/);
  const blocks = new Map(vat.blocks);
  blocks.delete('blade_length');
  assert.throws(() => check({ blocks }), /block 'blade_length' is missing/);
  blocks.set('blade_length', vat.blocks.get('position'));
  assert.throws(() => check({ blocks }), /block 'blade_length' is vertex/);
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

test('the committed manifest passes, and its images are the committed files', async () => {
  const { checkManifest, imageNames } = await load();
  const checked = checkManifest(readManifest(), 0.08 / 0.28);
  assert.deepEqual(checked.variants, ['pointed', 'split_tip', 'frayed', 'torn']);
  assert.deepEqual(checked.stages, ['healthy', 'withered']);
  const files = readdirSync(path.join(GLADE, 'assets/organs/grass_leaf')).filter((name) => name.endsWith('.png'));
  assert.deepEqual(imageNames(checked).sort(), files.sort());
});

test('the images of a variant follow each other from health 1 to 0', async () => {
  const { imageNames } = await load();
  assert.deepEqual(imageNames({ variants: ['a', 'b'], stages: ['healthy', 'yellow', 'withered'] }),
    ['a_healthy.png', 'a_yellow.png', 'a_withered.png', 'b_healthy.png', 'b_yellow.png', 'b_withered.png']);
});

test('faulty manifests and images are named', async () => {
  const { checkImageSize, checkManifest } = await load();
  const good = manifest();
  const vCollar = 0.08 / 0.28;
  checkManifest(good, vCollar);
  for (const stages of [undefined, [], ['healthy'], ['healthy', ''], 'healthy']) {
    assert.throws(() => checkManifest({ ...good, stages }, vCollar), /stages must list at least 2 image names/);
  }
  assert.throws(() => checkManifest({ ...good, size: [128] }, vCollar), /size must be/);
  assert.throws(() => checkManifest({ ...good, variants: [] }, vCollar), /non-empty list/);
  assert.throws(() => checkManifest({ ...good, v_collar: 0.5 }, vCollar), /v_collar is 0.5/);
  checkImageSize('a.png', { width: 128, height: 1024 }, good.size);
  assert.throws(() => checkImageSize('a.png', { width: 64, height: 1024 }, good.size), /a.png is 64 x 1024/);
});

test('checkVariants accepts the same list and names both lists otherwise', async () => {
  const { checkVariants } = await load();
  checkVariants(['a', 'b'], ['a', 'b']);
  for (const textures of [['b', 'a'], ['a'], ['a', 'b', 'c']]) {
    assert.throws(() => checkVariants(['a', 'b'], textures), (err) =>
      err.message.includes('organs.leaf.variants') && err.message.includes('["a","b"]') &&
      err.message.includes('variants.json') && err.message.includes(JSON.stringify(textures)));
  }
});

test('the committed flower bake passes, and a faulty one is named', async () => {
  const { checkFlowerVat, flowerParams } = await import('../public/worlds/glade/render/organ/flower-bake.mjs');
  const vat = await bake('stock_flower.vat.glb');
  checkFlowerVat(vat, 'stock_flower');
  assert.deepEqual(flowerParams(vat), { openingStages: 20, colouring: 'petals' });
  const faulty = [
    [{ species: 'stock_leaf' }, /species is "stock_leaf" version 1, expected 'stock_flower' version 1/],
    [{ speciesVersion: 2 }, /version 2, expected/],
    [{ frame: { up: '+Z', unit: 'm' } }, /frame is .*flower radius/],
    [{ blocks: new Map([...vat.blocks].filter(([name]) => name !== 'part')) }, /block 'part' is missing/],
    [{ blocks: new Map(vat.blocks).set('uv', { ...vat.blocks.get('uv'), components: 3 }) },
      /block 'uv' is vertex static 3/],
    [{ stageTimes: vat.stageTimes.toSpliced(3, 1, 0.16) }, /stage_times are .*expected k \/ 20/],
    [{ stageTimes: vat.stageTimes.slice(0, -1) }, /and then 2 \(wilted\)/],
    [{ speciesParams: { ...vat.speciesParams, opening_stages: 0 } }, /opening_stages is 0/],
    [{ speciesParams: { ...vat.speciesParams, stalk_z: -1 } }, /stalk_z is -1 .* CALYX_DEPTH 0.8/],
    [{ speciesParams: { ...vat.speciesParams, unfolds: 0.5 } }, /unfolds 0.5, .* UNFOLDS 0.45/],
    [{ speciesParams: { ...vat.speciesParams, colouring: 'ear' } },
      /colouring is "ear", expected one of petals, seed_head/],
  ];
  for (const [change, message] of faulty) {
    assert.throws(() => checkFlowerVat({ ...vat, ...change }, 'stock_flower'), message);
  }
});
