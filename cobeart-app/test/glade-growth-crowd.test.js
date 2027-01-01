// A crowd of both species of the new growth engine comes to rest in the small world of dev/growth-lab.mjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGrowth } = require('./helpers/glade-growth-plants');

const APART_MM = 75;
/** By measurement the last changes in wet ground are at 122 and 113 s. */
const WINDOW_S = [240, 300];

/** @param {number} side plants along each side of the crowd */
async function checkRest(firstSeed, side, rain) {
  const lib = { ...await loadGrowth(), ...await import('../public/worlds/glade/dev/growth-lab.mjs') };
  const lab = lib.createLab({ size_mm: side * APART_MM, rain, full: 0.12 });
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
  assert.equal(lab.grown.length, all.length, 'plants that live');
}

// A leaf judged without its own thirst makes water dearer once built, no longer pays, goes, and is built again for
// ever: in the second crowd also where the pressure allows for all that young leaves will drink.
for (const firstSeed of [1, 301]) {
  test(`in a mixed crowd on wet ground, seeds from ${firstSeed}, nobody builds or loses anything from 240 to 300 s`,
    () => checkRest(firstSeed, 6, 0.2));
}

test('nor does anybody in a small crowd in poor ground', () => checkRest(1, 4, 0.01));
