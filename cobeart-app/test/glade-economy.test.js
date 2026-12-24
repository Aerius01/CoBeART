// The prices and returns of engine/economy.mjs: equal to the reference model, and monotone and bounded on top.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/glade-economy.json');

const load = () => import('../public/worlds/glade/engine/economy.mjs');

const close = (actual, expected, label) => assert.ok(
  Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected)), `${label}: ${actual} is not ${expected}`);

const RATIOS = Array.from({ length: 101 }, (_, i) => i / 20);

test('price and delayFactor equal the reference', async () => {
  const { price, delayFactor } = await load();
  for (const [preset, resource, x, value, interest] of fixture.prices) {
    const { deadly, floor, rates } = fixture.presets[preset];
    const got = price(x, deadly[resource], floor[resource], rates);
    close(got.value, value, `value of ${preset} ${resource} at ${x}`);
    close(got.interest, interest, `interest of ${preset} ${resource} at ${x}`);
  }
  for (const [interest, delay, factor] of fixture.delays) close(delayFactor(interest, delay), factor, `delay ${delay}`);
});

test('presentValues and yieldWorth together equal the reference', async () => {
  const { presentValues, yieldWorth } = await load();
  for (const [preset, eValue, eInterest, wValue, wInterest, light, size, row] of fixture.worths) {
    const prices = { energy: { value: eValue, interest: eInterest }, water: { value: wValue, interest: wInterest } };
    fixture.delayList.forEach((delay, i) => close(
      yieldWorth(presentValues(prices, delay), fixture.presets[preset].flows, light, size), row[i],
      `${preset} light ${light} size ${size} delay ${delay}`));
  }
});

test('payProjects equals the reference loop and stays within its bounds', async () => {
  const { payProjects } = await load();
  for (const [n, { store, dt, projects, paid }] of fixture.payments.entries()) {
    const offers = Object.freeze(projects.map(([ratio, left, rate]) => Object.freeze({ ratio: Number(ratio), left, rate })));
    const got = payProjects(store, offers, dt);
    assert.equal(got.length, offers.length);
    got.forEach((amount, i) => {
      const { ratio, left, rate } = offers[i];
      close(amount, paid[i], `case ${n}, project ${i}`);
      assert.ok(amount >= 0 && amount <= left && amount <= rate * dt, `case ${n}: ${amount} exceeds its bounds`);
      if (ratio <= 1) assert.equal(amount, 0);
    });
    assert.ok(got.reduce((sum, amount) => sum + amount, 0) <= store * (1 + 1e-12), `case ${n} overspends`);
  }
});

test('the best return is paid first, ties in the given order', async () => {
  const { payProjects } = await load();
  const offer = (ratio) => ({ ratio, left: 1, rate: 1 });
  assert.deepEqual(payProjects(1.5, [offer(2), offer(3), offer(2), offer(1)], 1), [0.5, 1, 0, 0]);
  assert.deepEqual(payProjects(1, [offer(Infinity), offer(Infinity)], 1), [1, 0]);
});

test('projectReturn is worth over the price of the rest', async () => {
  const { projectReturn } = await load();
  assert.equal(projectReturn(3, 0.5, 2), 3);
  assert.equal(projectReturn(-1, 0.5, 2), -1);
  assert.equal(projectReturn(3, 0, 2), Infinity);
  assert.equal(projectReturn(-1, 0, 2), Infinity);
});

test('a scarcer resource is never worth less and never has a lower interest', async () => {
  const { price } = await load();
  for (const { deadly, floor, rates } of Object.values(fixture.presets)) {
    for (const resource of ['water', 'energy']) {
      const series = RATIOS.map((x) => price(x, deadly[resource], floor[resource], rates));
      for (let i = 1; i < series.length; i++) {
        assert.ok(series[i - 1].value >= series[i].value && series[i - 1].interest >= series[i].interest);
      }
    }
  }
});

// Only where nothing is discounted at another rate than the yield: a cost that falls faster than the income would let
// the net rise for a while.
test('a later yield is never worth more', async () => {
  const { presentValues, yieldWorth } = await load();
  const delays = Array.from({ length: 51 }, (_, i) => i / 5);
  const assertFalling = (prices, flows, light, size) => {
    const series = delays.map((delay) => yieldWorth(presentValues(prices, delay), flows, light, size));
    for (let i = 1; i < series.length; i++) {
      if (series[0] > 0) assert.ok(series[i] <= series[i - 1], `light ${light} size ${size} delay ${delays[i]}`);
    }
  };
  for (const [preset, eValue, eInterest, wValue, wInterest, light, size] of fixture.worths) {
    const { flows } = fixture.presets[preset];
    const energy = { value: eValue, interest: eInterest };
    assertFalling({ energy, water: { value: wValue, interest: eInterest } }, flows, light, size);
    assertFalling({ energy, water: { value: wValue, interest: wInterest } },
      { income: flows.income, photoWater: 0, water: 0, upkeep: 0 }, light, size);
  }
});
