// The GL calls of the organ renderers in public/worlds/glade/render/organ/, recorded by a stand-in context: Node has no
// WebGL.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ORGANS = path.join(__dirname, '../public/worlds/glade/assets/organs');

/**
 * A context that accepts every call and records it in `calls` as [name, ...arguments]. Constants are their own names,
 * queries answer the viewport or a large number, or that of `limits`; a uniform's location is its name.
 */
function fakeGl(calls, limits = {}) {
  return new Proxy({}, {
    get: (_, name) => (/^[A-Z0-9_]+$/.test(name) ? name : (...args) => {
      calls.push([name, ...args]);
      if (name === 'getUniformLocation') return args[1];
      if (name !== 'getParameter') return {};
      return args[0] === 'VIEWPORT' ? [0, 0, 64, 64] : limits[args[0]] ?? 1 << 16;
    }),
  });
}

const readOrgan = (file) => readFileSync(path.join(ORGANS, file));

/** A committed bake of assets/organs/. */
async function bakeOf(name) {
  const { parseVat } = await import('../public/worlds/glade/render/vat.mjs');
  const bytes = readOrgan(`${name}.vat.glb`);
  return parseVat(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
}

/** What a species is drawn with, as loadSpeciesAssets gives it but for the images. */
async function assetsOf(species) {
  const { SPECIES_LOOK } = await import('../public/worlds/glade/render/organ/species-look.mjs');
  const { leaf, flower, bendHeight } = SPECIES_LOOK[species.name];
  const { variants, stages } = JSON.parse(readOrgan(`${leaf}/variants.json`).toString());
  return {
    leaf: { vat: await bakeOf(leaf), textures: { variants, stages, size: [1, 1], images: [] } },
    flower: flower && { vat: await bakeOf(flower), petal: {} },
    bendHeight, hasStems: species.organs.stem !== undefined,
  };
}

/** The renderers of both species over the same plant data, on a context that records its calls in `calls`. */
async function createRecorded(calls) {
  const { SPECIES } = await import('../public/worlds/glade/species/index.mjs');
  const { createPlantData } = await import('../public/worlds/glade/render/organ/plant-data.mjs');
  const { createPlantRenderer, drawPlants } = await import('../public/worlds/glade/render/organ/plant-renderer.mjs');
  const { createGroup } = await import('../public/worlds/glade/render/organ/part-groups.mjs');
  const { partShape } = await import('../public/worlds/glade/render/organ/part-layout.mjs');
  const gl = fakeGl(calls);
  const data = createPlantData(gl);
  data.setPlants({ width: 6, rows: 1, used: 1, plantsPerRow: 2, data: new Float32Array(24) });
  const plants = {};
  const species = {};
  for (const [name, { create, defaults }] of Object.entries(SPECIES)) {
    species[name] = create(defaults());
    plants[name] = createPlantRenderer(gl, await assetsOf(species[name]), data);
  }
  /** A group of so many records of each kind. */
  const groupOf = (leafCount, liftCount, stemCount, flowerCount, version) => ({
    ...createGroup(), records: new Float32Array(28 * 9), lifts: new Float32Array(4 * 9),
    stems: new Float32Array(16 * 9), flowers: new Float32Array(20 * 9), leafCount, liftCount, stemCount,
    flowerCount, version,
  });
  /** The calls of drawing the plants of every species named in `groups`, in this order, with `change` in the shapes. */
  const drawAll = (groups, change = {}) => {
    for (const [name, own] of Object.entries(groups)) plants[name].setGroups(own);
    calls.length = 0;
    drawPlants(Object.keys(groups).map((name) => ({
      renderer: plants[name], shape: { ...partShape(species[name]), ...change },
    })), { flip: [1, 1] });
    return calls.slice();
  };
  /** The calls of drawing `groups` as plants of the species `name`. */
  const draw = (name, groups) => drawAll({ [name]: groups });
  return { plants, groupOf, draw, drawAll };
}

const callsOf = (calls, wanted) => calls.filter(([name]) => name === wanted).map(([, ...args]) => args);

test('the texture has a layer per variant and stage, and too many of them are refused', async () => {
  const { createLeafRenderer } = await import('../public/worlds/glade/render/organ/leaf-renderer.mjs');
  const { createPlantData, createRecordData } = await import('../public/worlds/glade/render/organ/plant-data.mjs');
  const vat = await bakeOf('grass_leaf');
  const { variants } = JSON.parse(readOrgan('grass_leaf/variants.json').toString());
  const create = (calls, stages, limits) => {
    const gl = fakeGl(calls, limits);
    createLeafRenderer(gl, { vat, textures: { variants, stages, size: [1, 1], images: [] } }, createPlantData(gl),
      createRecordData(gl), { lifted: false });
  };
  const stages = ['healthy', 'yellow', 'withered'];
  const calls = [];
  create(calls, stages);
  assert.equal(calls.find(([name]) => name === 'texImage3D')[6], 12);
  assert.deepEqual(calls.find(([name, u]) => name === 'uniform1i' && u === 'u_healthStages').slice(2), [3]);
  const limits = { MAX_ARRAY_TEXTURE_LAYERS: 11 };
  assert.throws(() => create([], stages, limits), /4 variants of 3 stages need 12 texture layers.* 11/);
  create([], ['healthy', 'withered'], limits);
});

test('all organs of a plant bend up to the height of its species, and a draw without one is refused', async () => {
  const { setViewAndWindUniforms } = await import('../public/worlds/glade/render/gl.mjs');
  const { draw, groupOf } = await createRecorded([]);
  const heights = (name) => callsOf(draw(name, [groupOf(2, 2, 1, 1, 1)]), 'uniform1f')
    .filter(([u]) => u === 'u_bendHeight').map(([, value]) => value);
  assert.deepEqual(heights('grass'), [0.08]);
  // Leaves, flowers, stem pieces and stalks.
  assert.deepEqual(heights('stock'), [0.25, 0.25, 0.25, 0.25]);
  assert.throws(() => setViewAndWindUniforms(fakeGl([]), {}, { flip: [1, 1] }),
    /bendHeight is undefined.*SPECIES_LOOK/);
});

test('stem pieces and stalks get the colours of their shape, only stalks ripen, and leaves their width', async () => {
  const { draw, drawAll, groupOf } = await createRecorded([]);
  const { BROWNING_STEMS } = await import('../public/worlds/glade/render/organ/part-layout.mjs');
  const valuesOf = (calls, name, uniform) => callsOf(calls, name).filter(([u]) => u === uniform)
    .map(([, value]) => value);
  const leafWidths = (calls) => valuesOf(calls, 'uniform1f', 'u_bladeWidth');
  // The shapes of the old engine draw the blades as they are baked.
  assert.deepEqual(leafWidths(draw('stock', [groupOf(2, 2, 0, 0, 1)])), [1]);
  assert.deepEqual(leafWidths(drawAll({ stock: [groupOf(2, 2, 0, 0, 1)] }, { bladeWidth: 0.5 })), [0.5]);
  const own = { low: [0.1, 0.2, 0.3], high: [0.4, 0.5, 0.6], darkens_m: [0.01, 0.02], stalksRipen: true };
  const changes = [[{}, BROWNING_STEMS, 120], [{ stemColours: own, colourAge: 7 }, own, 7]];
  for (const [change, colours, colourAge] of changes) {
    const calls = drawAll({ stock: [groupOf(0, 0, 1, 1, 1)] }, change);
    // The flowers, then their stalks.
    assert.deepEqual(valuesOf(calls, 'uniform1f', 'u_colourAge'), [colourAge, colourAge]);
    assert.deepEqual(valuesOf(calls, 'uniform3fv', 'u_lowColour'), [colours.low, colours.low]);
    assert.deepEqual(valuesOf(calls, 'uniform3fv', 'u_highColour'), [colours.high, colours.high]);
    assert.deepEqual(valuesOf(calls, 'uniform2fv', 'u_darkens'), [colours.darkens_m, colours.darkens_m]);
    assert.deepEqual(valuesOf(calls, 'uniform1f', 'u_ripens'), [colours.stalksRipen ? 1 : 0]);
  }
});

test('every organ is drawn once per group that has it, the blended stems after all others', async () => {
  const { draw, groupOf } = await createRecorded([]);
  const calls = draw('stock', [groupOf(3, 3, 5, 0, 1), groupOf(0, 0, 0, 0, 1), groupOf(2, 2, 0, 4, 1)]);
  // Leaves of two groups, flowers of one, the pieces of one and the stalks of one.
  assert.deepEqual(callsOf(calls, 'drawElementsInstanced').map((args) => args[4]), [3, 2, 4, 5, 4]);
  const order = calls.map(([name, arg]) => `${name} ${arg}`);
  const blended = order.indexOf('enable BLEND');
  assert.deepEqual(calls.slice(0, blended).filter(([name]) => name === 'drawElementsInstanced').length, 3);
  // What follows in the frame finds blending and culling off.
  assert.ok(order.lastIndexOf('disable BLEND') > order.lastIndexOf('drawElementsInstanced TRIANGLES'));
  assert.ok(order.lastIndexOf('disable CULL_FACE') > order.lastIndexOf('drawElementsInstanced TRIANGLES'));
});

test('each species draws its own records, whatever the other has, and the stems of all come last', async () => {
  const { drawAll, groupOf } = await createRecorded([]);
  const instances = (calls) => callsOf(calls, 'drawElementsInstanced').map((args) => args[4]);
  const stock = [groupOf(3, 3, 5, 4, 1)];
  const grass = [groupOf(6, 0, 0, 0, 1), groupOf(7, 0, 0, 0, 1)];
  assert.deepEqual(instances(drawAll({ grass, stock })), [6, 7, 3, 4, 5, 4]);
  const calls = drawAll({ stock, grass });
  assert.deepEqual(instances(calls), [3, 4, 6, 7, 5, 4]);
  const blended = calls.findIndex(([name, cap]) => name === 'enable' && cap === 'BLEND');
  assert.equal(instances(calls.slice(0, blended)).length, 4);
  assert.deepEqual(instances(drawAll({ stock })), [3, 4, 5, 4]);
});

test('leaves without lifts read none, and leaves on stems need one each', async () => {
  const calls = [];
  const { draw, groupOf } = await createRecorded(calls);
  const LIFT = 10;
  const enabled = (name, group) =>
    callsOf(draw(name, [group]), 'enableVertexAttribArray').map(([location]) => location);
  assert.ok(enabled('stock', groupOf(2, 2, 1, 1, 1)).includes(LIFT));
  assert.ok(!enabled('grass', groupOf(2, 0, 0, 0, 2)).includes(LIFT));
  assert.throws(() => draw('stock', [groupOf(2, 0, 1, 1, 3)]), /group 0 has 0 lifts for 2 leaves/);
});

test('the plant table is uploaded whole when its size is new, then only the texture rows in use', async () => {
  const { createPlantTable } = await import('../public/worlds/glade/render/organ/leaf-layout.mjs');
  const { createPlantData } = await import('../public/worlds/glade/render/organ/plant-data.mjs');
  const calls = [];
  const data = createPlantData(fakeGl(calls));
  assert.throws(() => data.bindPlants(), /call setPlants before/);
  // Two plants per texture row.
  const show = (table) => {
    calls.length = 0;
    data.setPlants(table);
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

test('a group uploads the records it has, once per version, and one that is empty or gone draws nothing', async () => {
  const calls = [];
  const { plants: { stock }, draw, groupOf } = await createRecorded(calls);
  const uploads = (groups) => {
    calls.length = 0;
    stock.setGroups(groups);
    return callsOf(calls, 'bufferData').map((args) => args[4]);
  };
  const drawn = (groups) => callsOf(draw('stock', groups), 'drawElementsInstanced').map((args) => args[4]);
  const full = groupOf(2, 2, 3, 4, 1);
  assert.deepEqual(uploads([full]), [2 * 28, 2 * 4, 3 * 16, 4 * 20]);
  assert.deepEqual(uploads([full]), []);
  assert.deepEqual(drawn([full]), [2, 4, 3, 4]);
  const empty = groupOf(0, 0, 0, 0, 2);
  assert.deepEqual(uploads([empty]), []);
  assert.deepEqual(drawn([empty]), []);
  assert.deepEqual(uploads([{ ...full, version: 3 }]), [2 * 28, 2 * 4, 3 * 16, 4 * 20]);
  assert.deepEqual(drawn([]), []);
  assert.throws(() => stock.setGroups([{ ...full, stemCount: 10, version: 4 }]),
    /stemCount 10 of group 0 does not fit/);
});

test('every species has a look whose files exist and whose variants are those its leaves pick from', async () => {
  const { SPECIES } = await import('../public/worlds/glade/species/index.mjs');
  const { drawsFlowers } = await import('../public/worlds/glade/engine/species.mjs');
  const { SPECIES_LOOK } = await import('../public/worlds/glade/render/organ/species-look.mjs');
  const { checkVariants, checkLeafVat } = await import('../public/worlds/glade/render/organ/leaf-bake.mjs');
  const { checkFlowerVat } = await import('../public/worlds/glade/render/organ/flower-bake.mjs');
  assert.deepEqual(Object.keys(SPECIES_LOOK).sort(), Object.keys(SPECIES).sort());
  for (const [name, { create, defaults }] of Object.entries(SPECIES)) {
    const species = create(defaults());
    const assets = await assetsOf(species);
    checkLeafVat(assets.leaf.vat, SPECIES_LOOK[name].leaf);
    checkVariants(species.organs.leaf.variants, assets.leaf.textures.variants);
    assert.equal(assets.flower !== null, drawsFlowers(species), name);
    if (assets.flower) checkFlowerVat(assets.flower.vat, SPECIES_LOOK[name].flower);
  }
});

test('a species whose flower is not drawn needs no flower bake, and none is loaded', async (t) => {
  const { SPECIES } = await import('../public/worlds/glade/species/index.mjs');
  const { loadSpeciesAssets } = await import('../public/worlds/glade/render/organ/species-look.mjs');
  const { fetch: realFetch, createImageBitmap: realBitmap } = globalThis;
  t.after(() => Object.assign(globalThis, { fetch: realFetch, createImageBitmap: realBitmap }));
  const asked = [];
  let size = [];
  globalThis.fetch = async (url) => {
    const file = new URL(url);
    asked.push(file.pathname);
    const response = new Response(readFileSync(file));
    if (file.pathname.endsWith('variants.json')) ({ size } = await response.clone().json());
    return response;
  };
  // Node decodes no images; the loaders only check their size.
  globalThis.createImageBitmap = async () => ({ width: size[0], height: size[1] });
  const base = pathToFileURL(`${ORGANS}${path.sep}`);
  for (const [name, { create, defaults }] of Object.entries(SPECIES)) {
    const species = create(defaults());
    const flower = { ...species.organs.flower, drawn: false };
    const assets = await loadSpeciesAssets(base, { ...species, organs: { ...species.organs, flower } });
    assert.equal(assets.flower, null, name);
  }
  assert.ok(asked.length > 0);
  assert.deepEqual(asked.filter((file) => file.includes('_flower')), []);
});
