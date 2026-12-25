// Leaf record and plant table layout (public/worlds/glade/render/organ/leaf-layout.mjs, an ES module).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../public/worlds/glade/render/organ/leaf-layout.mjs');

/** Distinct values that survive Float32 exactly, so a swapped slot shows. */
const LEAF = {
  base: [1, 2, 3], axis: [0, -0.25, 0.75], azimuth_rad: 7, angle_offset_rad: 15, scale: 4, sheath_offset_m: 16,
  age: 8, enclosed_m: 11, health: 9, fade: 10, phase: 12,
};

const LIMITS = { plantCount: 5, variantCount: 4 };

test('writeLeaf fills every slot in the order of the interface', async () => {
  const { LEAF_FLOATS, writeLeaf } = await load();
  const out = new Float32Array(3 * LEAF_FLOATS).fill(-99);
  writeLeaf(out, 1, LEAF, 13, 2, { plantCount: 14, variantCount: 4 });
  assert.equal(LEAF_FLOATS, 28);
  // The encloser is one that is full grown for good: own sheath 4 * 0.08 + 16, then the enclosed 11.
  assert.deepEqual([...out.subarray(28, 56)], [
    1, 2, 3, 4, 7, 15, -8, 16, Math.fround(-Math.PI / 2), 0.25, 0.25, 0.25, 9, 9, 10, 12,
    Math.fround(27.32), -2, 0, 13, 0, 0, 0, 2, 0, 0, 0, 0]);
  assert.ok(out.subarray(0, 28).every((v) => v === -99) && out.subarray(56).every((v) => v === -99));
});

test('a leaf that still extends is stored by its sheath offset at full length', async () => {
  const { LEAF_FLOATS, writeLeaf } = await load();
  const out = new Float32Array(LEAF_FLOATS);
  // Half extended at age 1.
  writeLeaf(out, 0, { ...LEAF, age: 1, enclosed_m: 0 }, 0, 0, LIMITS);
  assert.deepEqual([out[6], out[7], out[16]], [-1, 32, 0]);
});

test('writeLeaf rejects a plant index or variant out of range, naming the value', async () => {
  const { LEAF_FLOATS, writeLeaf } = await load();
  const out = new Float32Array(LEAF_FLOATS);
  for (const plant of [-1, 5, 1.5, NaN]) {
    assert.throws(() => writeLeaf(out, 0, LEAF, plant, 0, LIMITS), new RegExp(`plant index ${plant} `));
  }
  for (const variant of [-1, 4, 0.5, NaN]) {
    assert.throws(() => writeLeaf(out, 0, LEAF, 0, variant, LIMITS), new RegExp(`variant ${variant} `));
  }
});

test('writeLeaf rejects a record that does not fit and a downward shoot', async () => {
  const { LEAF_FLOATS, writeLeaf } = await load();
  const out = new Float32Array(LEAF_FLOATS);
  assert.throws(() => writeLeaf(out, 1, LEAF, 0, 0, LIMITS), /does not fit 28 floats/);
  assert.throws(() => writeLeaf(out, -1, LEAF, 0, 0, LIMITS), /does not fit/);
  assert.throws(() => writeLeaf(out, 0, { ...LEAF, axis: [0, 0, -1] }, 0, 0, LIMITS), /axis z is -1/);
});

test('writeLeaf rejects a missing or non-finite number, naming the record and the field', async () => {
  const { LEAF_FLOATS, writeLeaf } = await load();
  const out = new Float32Array(3 * LEAF_FLOATS);
  const { phase, ...noPhase } = LEAF;
  const cases = [
    [noPhase, /leaf record 2: phase is missing or not a finite number/],
    [{ ...LEAF, age: NaN }, /leaf record 2: age is missing or not a finite number/],
    [{ ...LEAF, base: [1, NaN, 3] }, /leaf record 2: base\[1\] is missing or not a finite number/],
    [{ ...LEAF, phase: null }, /leaf record 2: phase is missing or not a finite number/],
    [{ ...LEAF, age: 0 }, /leaf record 2: age is 0/],
    [{ ...LEAF, scale: Infinity }, /leaf record 2: scale is missing or not a finite number/],
    [{ ...LEAF, base: undefined }, /leaf record 2: base is missing/],
  ];
  for (const [leaf, message] of cases) assert.throws(() => writeLeaf(out, 2, leaf, 0, 0, LIMITS), message);
});

test('20,000 plants fit the plant table under small texture limits, twelve floats each in order', async () => {
  const { PLANT_FLOATS, PLANT_TEXELS, createPlantTable } = await load();
  for (const maxSize of [2048, 4096, 16384]) {
    const table = createPlantTable(20000, maxSize);
    assert.ok(table.width <= maxSize && table.rows <= maxSize);
    assert.equal(table.width, table.plantsPerRow * PLANT_TEXELS);
    assert.ok(table.plantsPerRow * table.rows >= 20000);
    assert.equal(table.data.length, table.width * table.rows * 4);
    // Plant i's first texel is (3 * (i % plantsPerRow), floor(i / plantsPerRow)), as the shader computes it.
    for (const i of [0, table.plantsPerRow - 1, table.plantsPerRow, 19999]) {
      const texel = Math.floor(i / table.plantsPerRow) * table.width + PLANT_TEXELS * (i % table.plantsPerRow);
      assert.equal(i * PLANT_FLOATS, texel * 4);
    }
  }
});

test('the plant table rejects a bad count and one that cannot fit', async () => {
  const { createPlantTable } = await load();
  assert.throws(() => createPlantTable(0, 4096), /positive integer, got 0/);
  assert.throws(() => createPlantTable(1.5, 4096), /positive integer/);
  assert.throws(() => createPlantTable(100, 8), /MAX_TEXTURE_SIZE 8/);
});
