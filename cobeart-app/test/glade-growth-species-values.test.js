// The sliders of a species of the new growth engine, and the species that their values give.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadGrowth } = require('./helpers/glade-growth-plants');

const loadValues = async () => ({
  ...await loadGrowth(), ...await import('../public/worlds/glade/growth/species-values.mjs'),
});

test('every given number of a species gets a control, and no derived one', async () => {
  const m = await loadValues();
  for (const species of [m.GRASS, m.GRASS_TUFT, m.STOCK]) {
    const controls = m.valueControls(species);
    const keys = controls.map(({ key }) => key);
    for (const derived of ['leaf.size', 'leaf.scale', 'leaf.area_factor', 'leaf.grown_s', 'flower.opening_age']) {
      assert.ok(!keys.includes(derived), derived);
    }
    for (const given of ['leaf.income', 'stem.tuft_pieces', 'rules.flower.main.from', 'rules.branch.splay_rad.1']) {
      assert.ok(keys.includes(given), given);
    }
    const wholes = controls.filter(({ step }) => step === 1).map(({ key }) => key);
    assert.ok(wholes.includes('stem.tuft_pieces') && wholes.includes('rules.branch.above'));
    assert.ok(!wholes.includes('leaf.cost') && !wholes.includes('mind.choice'));
    for (const { key, start, min, max } of controls) assert.ok(min <= start && start <= max && min < max, key);
    const starts = Object.fromEntries(controls.map(({ key, start }) => [key, start]));
    assert.deepEqual(m.withValues(species, starts), species);
    const changed = m.withValues(species, { ...starts, 'rules.branch.splay_rad.1': 1.4, 'rules.flower.main.from': 7 });
    assert.equal(changed.rules.branch.splay_rad[1], 1.4);
    assert.equal(changed.rules.branch.splay_rad[0], species.rules.branch.splay_rad[0]);
    assert.equal(changed.rules.flower.main.from, 7);
  }
});
