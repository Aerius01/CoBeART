// A crowd of both species of the new growth engine comes to rest in the small world of dev/growth-world.mjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGrowth } = require('./helpers/glade-growth-plants');

const APART_MM = 75;
/** By measurement the last changes are at 122 and 217 s in wet ground, and at 120 s or before in the poor ones. */
const WINDOW_S = [240, 300];

/**
 * @param {number} side plants along each side of the crowd
 * @param {{rain: number, full?: number, living?: number}} ground `living` plants at the end, all if left out
 */
async function checkRest(firstSeed, side, { rain, full = 0.12, living = side * side }) {
  const lib = await loadGrowth();
  const lab = lib.createLab({ size_mm: side * APART_MM, rain, full });
  for (let i = 0; i < side * side; i++) {
    const [column, row] = [i % side, Math.floor(i / side)];
    lib.addPlant(lab, lib.SPECIES[(column + row) % 2], firstSeed + i, (column + 0.5) * APART_MM,
      (row + 0.5) * APART_MM);
  }
  const all = [...lab.grown];
  const printAll = () => all.map(({ plant }) => lib.printOf(plant));
  lib.runUntil(lab, WINDOW_S[0]);
  const before = printAll();
  lib.runUntil(lab, WINDOW_S[1], ({ time }) => printAll().forEach((print, i) =>
    assert.equal(print, before[i], `${all[i].plant.species.name} ${firstSeed + i} changed at ${time} s`)));
  assert.equal(lab.grown.length, living, 'plants that live');
}

// A leaf judged without its own thirst makes water dearer once built, no longer pays, goes, and is built again for
// ever: in the second crowd also where the pressure allows for all that young leaves will drink.
for (const firstSeed of [1, 301]) {
  test(`in a mixed crowd on wet ground, seeds from ${firstSeed}, nobody builds or loses anything from 240 to 300 s`,
    () => checkRest(firstSeed, 6, { rain: 0.2 }));
}

// One seedling dies early.
test('nor does anybody in a small crowd in poor ground', () => checkRest(1, 4, { rain: 0.01, living: 15 }));

// Priced by the water of the ground as it is, a leaf not built yet looks cheap: built, it dries the ground, water gets
// dear, it goes, and is built again for ever. These two crowds did so then; in the second three seedlings die early.
for (const [firstSeed, ground] of [
  [901, { rain: 0.01, full: 0.02 }], [601, { rain: 0.0075, full: 0.04, living: 22 }],
]) {
  test(`nor in poor ground that holds little, rain ${ground.rain} and at most ${ground.full} per cell, ` +
    `seeds from ${firstSeed}`, () => checkRest(firstSeed, 5, ground));
}
