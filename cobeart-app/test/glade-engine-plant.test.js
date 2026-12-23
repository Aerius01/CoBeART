// The growth step of public/worlds/glade/engine/: energy, starvation, transfer, choice and the string.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  SEEDS, loadEngine, makeSpecies, fixedSpecies, shootSymbol, feed, run, allLeaves, livingLeaves, livingSize,
} = require('./helpers/glade-engine-species.js');

const close = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-12, `${message}: ${actual}, expected ${expected}`);

function records(engine, plant, species) {
  const out = new Float32Array(16 * engine.leafCount(plant));
  const end = engine.poseLeaves(plant, species, 1, 0, out, 0);
  return [...out.subarray(0, 16 * end)];
}

/** Fed, starved, partly fed, cut off until death: the phases of a life. */
const LIFE = [[20, 1], [4, 0], [10, 1], [8, 0.4], [6, 1.5], [60, 0]];

test('the same seed and feeding give the same plant, other seeds other plants', async () => {
  const engine = await loadEngine();
  const species = makeSpecies();
  const grown = (seed) => {
    const plant = engine.createPlant(species, seed, [0.15]);
    run(engine, plant, species, 15);
    run(engine, plant, species, 3, 0.2);
    return [engine.plantString(plant), records(engine, plant, species)];
  };
  const seen = new Set();
  for (const seed of SEEDS) {
    assert.deepEqual(grown(seed), grown(seed));
    seen.add(JSON.stringify(grown(seed)[1]));
  }
  assert.equal(seen.size, SEEDS.length);
  assert.match(engine.plantString(engine.createPlant(species, 1, [0.15])), /^S0 L1 B1 A2$/);
});

test('energy taken equals the change of the plant energy plus what was consumed, at every step', async () => {
  const engine = await loadEngine();
  for (const seed of SEEDS) {
    const species = makeSpecies({ share: 0.4 });
    const plant = engine.createPlant(species, seed, [0.2]);
    let deaths = 0;
    let births = 0;
    let i = 0;
    for (const [seconds, supply] of LIFE) {
      for (let t = 0; t < seconds; i++) {
        const dt = [1 / 6, 0.05, 0.31, 0, 1 / 60][i % 5];
        t += dt;
        const [before] = engine.plantEnergy(plant, species);
        const result = feed(engine, plant, species, supply * [1, 0.7, 0.9][i % 3], dt);
        const [after] = engine.plantEnergy(plant, species);
        assert.ok(Math.abs(result.taken[0] - (after - before) - result.consumed[0]) < 1e-9,
          `seed ${seed} step ${i}: taken ${result.taken[0]}, change ${after - before}, consumed ${result.consumed[0]}`);
        assert.ok(plant.reserve[0] >= -1e-9, `seed ${seed} step ${i}: reserve ${plant.reserve[0]}`);
        deaths += result.deaths;
        births += result.births;
      }
    }
    assert.ok(births > 10 && deaths > 10, `seed ${seed}: ${births} births, ${deaths} deaths`);
    assert.ok(plant.dead && plant.gone, `seed ${seed} should have died`);
    assert.deepEqual(engine.demand(plant, species, 1), [0]);
    assert.deepEqual(engine.plantEnergy(plant, species), [0]);
    assert.equal(engine.plantString(plant), '');
  }
});

test('under constant supply the living size settles at absorb_max / upkeep and follows absorb_max', async () => {
  const engine = await loadEngine();
  const settled = (absorb) => {
    const species = makeSpecies({ absorb });
    let sum = 0;
    let samples = 0;
    for (const seed of SEEDS) {
      const plant = engine.createPlant(species, seed, [0.1]);
      run(engine, plant, species, 90);
      for (let i = 0; i < 360; i++) {
        feed(engine, plant, species, 1, 1 / 6);
        sum += livingSize(plant);
        samples++;
      }
    }
    return sum / samples;
  };
  const single = settled(0.15);
  const double = settled(0.3);
  assert.ok(Math.abs(single - 20) <= 2, `size ${single}, expected 20`);
  assert.ok(Math.abs(double - 40) <= 4, `size ${double}, expected 40`);
  assert.ok(Math.abs(double / single - 2) < 0.2, `${double} is not twice ${single}`);
});

test('a heavier side shoot weight gives clearly more shoots', async () => {
  const engine = await loadEngine();
  const shoots = (sideWeight) => {
    const species = makeSpecies({ sideWeight });
    return SEEDS.reduce((sum, seed) =>
      sum + run(engine, engine.createPlant(species, seed, [0.1]), species, 20).shoots.length, 0) / SEEDS.length;
  };
  const heavy = shoots(1);
  const light = shoots(0.03);
  assert.ok(heavy > 1.5 * light, `weight 1 gave ${heavy} shoots, weight 0.03 gave ${light}`);
});

test('chooseBuild keeps the pending place, draws over weights and ignores weightless offers', async () => {
  const { chooseBuild } = await loadEngine();
  const offers = [{ place: 4, weight: 1 }, { place: 7, weight: 0 }, { place: 9, weight: 3 }];
  const never = () => assert.fail('drew although the pending place still offers');
  assert.equal(chooseBuild(offers, 9, never), offers[2]);
  assert.equal(chooseBuild(offers, 7, never), offers[1]);
  assert.equal(chooseBuild(offers, 5, () => 0.2), offers[0]);
  assert.equal(chooseBuild(offers, null, () => 0.25), offers[2]);
  assert.equal(chooseBuild(offers, null, () => 0.999999), offers[2]);
  assert.equal(chooseBuild([offers[1]], null, never), null);
  assert.equal(chooseBuild([], 3, never), null);
});

test('a chosen build is kept until paid, and another is drawn once its place is gone', async () => {
  const engine = await loadEngine();
  let kept = 0;
  let redrawn = 0;
  for (const seed of SEEDS) {
    const species = makeSpecies({ sideWeight: 1 });
    const plant = engine.createPlant(species, seed, [0.1]);
    run(engine, plant, species, 12);
    for (let i = 0; i < 600; i++) {
      const before = plant.pending?.place ?? null;
      // Too little to build for a while at a time, then enough.
      feed(engine, plant, species, i % 90 < 45 ? 0.75 : 1.2, 1 / 6);
      if (before === null || plant.dead) continue;
      const stillThere = plant.symbols.some((s) => s.seq === before);
      if (!stillThere) {
        assert.notEqual(plant.pending?.place, before);
        if (plant.pending !== null) redrawn++;
      } else {
        // The place is still there, so the choice may only change by being built, which removes it.
        assert.equal(plant.pending?.place, before, `seed ${seed} step ${i}: the choice changed without being built`);
        kept++;
      }
    }
  }
  assert.ok(kept > 100 && redrawn > 0, `kept ${kept}, redrawn ${redrawn}`);
});

/** A leaf of size 1 and an apex offering the rank 2 leaf, of size 0.7, a phyllochron later; no upkeep, no reserve. */
function apexCase(engine) {
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), L(), { kind: 'A', rank: 2 }], { upkeep: 0 });
  const plant = engine.createPlant(species, 1, [0.05]);
  const apex = plant.symbols.find((s) => s.kind === 'A');
  return { species, plant, apex, cost: 0.05 * 0.7 };
}

test('a build is paid once the reserve reaches its cost, and the choice is kept until then', async () => {
  const engine = await loadEngine();
  const short = apexCase(engine);
  const below = engine.stepPlant(short.plant, short.species, [short.cost * (1 - 1e-6)], short.species.phyllochron_s);
  assert.deepEqual([below.births, short.plant.pending], [0, { place: short.apex.seq, action: 'leaf' }]);
  const exact = apexCase(engine);
  const equal = engine.stepPlant(exact.plant, exact.species, [exact.cost], exact.species.phyllochron_s);
  assert.equal(equal.births, 1);
});

test('when the place of a pending build disappears, another is chosen in the same step', async () => {
  const engine = await loadEngine();
  // The bud of the older leaf offers from the start, the apex a phyllochron later.
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), L(), { kind: 'B', rank: -2, azimuth: 0 }, L(),
    { kind: 'A', rank: 2 }], { wilt: 1 });
  const plant = engine.createPlant(species, 1, [0.1]);
  const [bud, apex] = plant.symbols.filter((s) => s.kind === 'B' || s.kind === 'A');
  const upkeep = species.organs.leaf.upkeep[0];
  engine.stepPlant(plant, species, [2 * upkeep * 0.1], 0.1);
  assert.deepEqual(plant.pending, { place: bud.seq, action: 'side shoot' });
  // Only the younger leaf is paid, so the older one dies and takes its bud.
  assert.equal(engine.stepPlant(plant, species, [upkeep], 1).deaths, 1);
  assert.deepEqual(plant.pending, { place: apex.seq, action: 'leaf' });
});

test('what a build costs above what its leaves hold is consumed', async () => {
  const engine = await loadEngine();
  const { species, plant, cost: held } = apexCase(engine);
  const offer = species.rules.A;
  species.rules.A = (symbol, ctx) => {
    const build = offer(symbol, ctx);
    return build && { ...build, cost: [0.06] };
  };
  const [before] = engine.plantEnergy(plant, species);
  const result = engine.stepPlant(plant, species, [0.06], species.phyllochron_s);
  const [after] = engine.plantEnergy(plant, species);
  assert.equal(result.births, 1);
  close(result.consumed[0], 0.06 - held, 'consumed');
  close(after - before, 0.06 - result.consumed[0], 'change of the plant energy');
});

test('a shoot whose apex does not follow its dying leaf loses it and never grows again', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), L(), { kind: '[' },
    shootSymbol(1, [0.004, 0, 0], 1, 0.2), L(), { kind: ']' }, { kind: 'A', rank: 2 }]);
  const plant = engine.createPlant(species, 1, [0.1]);
  const [main, side] = allLeaves(plant);
  let births = 0;
  // Exactly the upkeep of the side shoot's leaf, the younger one.
  for (let i = 0; i < 40 && main.death === null; i++) {
    births += engine.stepPlant(plant, species, [species.organs.leaf.upkeep[0] * 0.5], 0.5).births;
  }
  assert.ok(main.death !== null);
  assert.equal(engine.plantString(plant), 'S0 L1 [S1 L1]');
  for (let i = 0; i < 30; i++) births += feed(engine, plant, species, 1, 1 / 6).births;
  assert.equal(births, 0);
  assert.equal(engine.plantString(plant), '[S1 L1]');
  assert.deepEqual([plant.dead, side.death, side.health], [false, null, 1]);
});

test('starved leaves die oldest first in each shoot, one damaged at a time, and damage stays', async () => {
  const engine = await loadEngine();
  for (const seed of SEEDS) {
    const species = makeSpecies();
    const plant = engine.createPlant(species, seed, [0.1]);
    run(engine, plant, species, 40);
    const last = new Map();
    const health = new Map();
    const dead = new Set();
    const check = () => {
      for (const { symbol, leaves } of plant.shoots) {
        const damaged = leaves.filter((l) => l.death === null && l.health < 1);
        assert.ok(damaged.length <= 1, `seed ${seed}: ${damaged.length} damaged living leaves in one shoot`);
        for (const leaf of leaves) {
          assert.ok(leaf.health <= (health.get(leaf) ?? 1), `seed ${seed}: health rose`);
          health.set(leaf, leaf.health);
          if (dead.has(leaf)) assert.ok(leaf.death !== null && leaf.health === 0);
          else if (leaf.death !== null) {
            assert.ok(leaf.seq > (last.get(symbol) ?? -1), `seed ${seed}: a shoot lost a younger leaf first`);
            assert.ok(leaves.every((o) => o.seq >= leaf.seq || o.death !== null), `seed ${seed}: an older leaf lives`);
            last.set(symbol, leaf.seq);
            dead.add(leaf);
          }
        }
      }
    };
    const phase = (seconds, supply) => {
      for (let i = 0; i < seconds * 6; i++) {
        feed(engine, plant, species, supply, 1 / 6);
        check();
      }
    };
    const full = livingLeaves(plant).length;
    phase(2.5, 0);
    const damaged = livingLeaves(plant).filter((l) => l.health < 1);
    assert.ok(damaged.length > 0 && dead.size > 0, `seed ${seed}: nothing starved`);
    const before = damaged.map((l) => l.health);
    const reduced = livingLeaves(plant).length;
    assert.ok(reduced < full);
    // Twice the demand pays every leaf again at once.
    phase(1 / 6, 2);
    const newest = Math.max(...allLeaves(plant).map((l) => l.seq));
    assert.deepEqual(damaged.map((l) => l.health), before, `seed ${seed}: damage changed with feeding`);
    // check() holds from here on that no health rises again.
    phase(20, 1);
    assert.ok(livingLeaves(plant).some((l) => l.seq > newest), `seed ${seed}: no new leaf after feeding`);
    assert.ok(livingLeaves(plant).length > reduced, `seed ${seed}: did not grow back`);
    phase(60, 0);
    assert.ok(plant.dead);
  }
});

const L = (size = 1) => ({ kind: 'L', size });
const HAND = { cost: 0.05, upkeep: 0.0075, wilt: 2, share: 0.4 };

test('a dying leaf passes its share and its credit to the next younger leaf of its shoot', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), L(), L(), L()], HAND);
  const plant = engine.createPlant(species, 1, [0.05 * 3]);
  const [first, second, third] = allLeaves(plant);
  // Nothing is paid: the oldest dies and 0.4 * 0.05 goes to the second.
  let result = engine.stepPlant(plant, species, [0], 2);
  assert.equal(result.deaths, 1);
  assert.ok(first.death !== null);
  close(second.credit[0], 0.02, 'credit after the first death');
  close(result.consumed[0], 0.03, 'consumed');
  // The second pays 0.015 from that credit; the third misses all of it, so the oldest, the second, dies.
  result = engine.stepPlant(plant, species, [0], 2);
  assert.equal(result.deaths, 1);
  assert.ok(second.death !== null && third.death === null);
  close(third.credit[0], 0.02 + 0.005, 'share and remaining credit');
  close(second.credit[0], 0, 'dead leaf credit');
  close(plant.reserve[0], 0, 'reserve');
  close(result.consumed[0], 0.015 + 0.03, 'consumed');
  // The third lives on its credit before the reserve.
  result = engine.stepPlant(plant, species, [0.01], 1);
  close(third.credit[0], 0.025 - 0.0075, 'credit spent');
  close(plant.reserve[0], 0.01, 'reserve kept');
  assert.equal(third.health, 1);
});

test('a dead leaf that still fades counts in neither the living size nor the demand', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), L(), L(0.5)], HAND);
  const plant = engine.createPlant(species, 1, [0.075]);
  assert.equal(engine.stepPlant(plant, species, [0], 2).deaths, 1);
  assert.equal(engine.leafCount(plant), 2);
  assert.equal(engine.livingSize(plant), 0.5);
  // With the reserve full the demand is the upkeep alone, below what absorb_max allows.
  engine.stepPlant(plant, species, [species.reserve_max[0] - plant.reserve[0]], 0);
  const dt = 0.01;
  close(engine.demand(plant, species, dt)[0], HAND.upkeep * 0.5 * dt, 'demand');
});

test('a leaf paid half its upkeep wilts at half the rate', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), L()], HAND);
  // The energy is the leaf's cost, so no reserve is left.
  const plant = engine.createPlant(species, 1, [HAND.cost]);
  const dt = 0.5;
  engine.stepPlant(plant, species, [0.5 * HAND.upkeep * dt], dt);
  close(allLeaves(plant)[0].health, 1 - 0.5 * dt / HAND.wilt, 'health');
});

test('with no younger leaf in its shoot the share goes to the reserve', async () => {
  const engine = await loadEngine();
  const symbols = [shootSymbol(0, [0, 0, 0], 0, 0), L(), { kind: '[' }, shootSymbol(1, [0, 0, 0], 1, 0), L(0.5),
    { kind: ']' }];
  const species = fixedSpecies(symbols, HAND);
  const plant = engine.createPlant(species, 1, [0.075]);
  // Exactly the upkeep of the younger leaf, in the side shoot.
  const result = engine.stepPlant(plant, species, [0.0075], 2);
  assert.equal(result.deaths, 1);
  close(plant.reserve[0], 0.02, 'reserve');
  close(result.consumed[0], 0.0075 + 0.03, 'consumed');
  assert.deepEqual(livingLeaves(plant).map((l) => [l.size, l.health, l.credit[0]]), [[0.5, 1, 0]]);
});

test('a dead leaf takes its bud at once, stays while it fades and is then removed', async () => {
  const engine = await loadEngine();
  const symbols = [shootSymbol(0, [0, 0, 0], 0, 0), L(), { kind: 'B', rank: 1, azimuth: 0 }, L(),
    { kind: 'B', rank: 1, azimuth: 0 }, { kind: 'A', rank: 2 }];
  const species = fixedSpecies(symbols, { wilt: 1, fade: 1 });
  const plant = engine.createPlant(species, 1, [0.1]);
  engine.stepPlant(plant, species, [0.0075], 1);
  assert.equal(engine.plantString(plant), 'S0 L1 L1 B1 A2');
  engine.stepPlant(plant, species, [0.00375], 0.5);
  assert.equal(engine.plantString(plant), 'S0 L1 L1 B1 A2');
  assert.equal(engine.leafCount(plant), 2);
  engine.stepPlant(plant, species, [0.00375], 0.5);
  assert.equal(engine.leafCount(plant), 2);
  engine.stepPlant(plant, species, [0], 0);
  assert.equal(engine.leafCount(plant), 1);
  assert.equal(engine.plantString(plant), 'S0 L1 B1 A2');
});

test('a plant that loses its last leaf is dead at once and gone when it has faded', async () => {
  const engine = await loadEngine();
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), L()], { wilt: 1, fade: 1 });
  const plant = engine.createPlant(species, 1, [0.07]);
  // The first second is paid from the reserve of 0.02 as far as it goes.
  engine.stepPlant(plant, species, [0], 1);
  assert.equal(plant.dead, false);
  const result = engine.stepPlant(plant, species, [0], 10);
  assert.deepEqual([plant.dead, plant.gone, plant.reserve[0], result.births], [true, false, 0, 0]);
  engine.stepPlant(plant, species, [0], 0.5);
  assert.deepEqual([plant.gone, engine.leafCount(plant)], [false, 1]);
  engine.stepPlant(plant, species, [0], 0.5);
  engine.stepPlant(plant, species, [0], 0);
  assert.deepEqual([plant.gone, engine.leafCount(plant)], [true, 0]);
});

/** Feeds exactly the upkeep of all leaves but the oldest until `shoot` is gone from the string. */
function starveOldest(engine, plant, species, order) {
  for (let i = 0; i < 40 && plant.shoots.some((s) => s.symbol.order === order); i++) {
    const rest = livingLeaves(plant).sort((a, b) => a.seq - b.seq);
    if (plant.shoots.find((s) => s.symbol.order === order).leaves.some((l) => l.death === null)) rest.shift();
    const size = rest.reduce((sum, leaf) => sum + leaf.size, 0);
    engine.stepPlant(plant, species, [species.organs.leaf.upkeep[0] * size * 0.5], 0.5);
  }
}

test('a dead parent shoot leaves its side shoot with its base, axis and leaves, and it keeps growing', async () => {
  const engine = await loadEngine();
  const side = shootSymbol(1, [0.004, 0.001, 0], 1.2, 0.3);
  const species = fixedSpecies([shootSymbol(0, [0, 0, 0], 0, 0), L(), { kind: '[' }, side, L(), { kind: 'A', rank: 2 },
    { kind: ']' }]);
  const plant = engine.createPlant(species, 1, [0.1]);
  const leaf = plant.shoots[1].leaves[0];
  starveOldest(engine, plant, species, 0);
  assert.equal(engine.plantString(plant), '[S1 L1 A2]');
  assert.equal(plant.dead, false);
  assert.equal(plant.shoots[0].leaves[0], leaf);
  const axis = (record) => [...record.subarray(0, 3), record[4], record[5]];
  const out = new Float32Array(16);
  engine.poseLeaves(plant, species, 1, 0, out, 0);
  const expected = Float32Array.of(...side.base, Math.sin(0.3) * Math.cos(1.2), Math.sin(0.3) * Math.sin(1.2));
  assert.deepEqual(axis(out), [...expected]);
  run(engine, plant, species, 5);
  assert.ok(plant.shoots[0].leaves.length > 5, `the side shoot stopped at ${engine.plantString(plant)}`);
  assert.match(engine.plantString(plant), /^\[S1 L1 .*L\d+ .*A\d+.*\]/);
});

test('symbols after an emptied shoot stay with their own shoot, and its side shoot moves up in place', async () => {
  const engine = await loadEngine();
  // S1's leaf is the oldest; S2 hangs inside S1, and the main shoot goes on after S1's bracket.
  const symbols = [shootSymbol(0, [0, 0, 0], 0, 0),
    { kind: '[' }, shootSymbol(1, [0.01, 0, 0], 1, 0.2), L(),
    { kind: '[' }, shootSymbol(2, [0.02, 0, 0], 2, 0.4), L(), { kind: 'A', rank: 2 }, { kind: ']' },
    { kind: ']' }, L(), { kind: 'A', rank: 7 }];
  const species = fixedSpecies(symbols);
  const plant = engine.createPlant(species, 1, [0.15]);
  starveOldest(engine, plant, species, 1);
  assert.equal(engine.plantString(plant), 'S0 [S2 L1 A2] L1 A7');
  assert.deepEqual(plant.shoots.map((s) => [s.symbol.order, s.symbol.base[0], s.leaves.length, s.others.length]),
    [[0, 0, 1, 1], [2, 0.02, 1, 1]]);
  run(engine, plant, species, 3);
  assert.ok(plant.shoots[0].leaves.length > 2 && plant.shoots[1].leaves.length > 2);
});

test('the string stays bounded over ten minutes of alternating feeding and shortage', async () => {
  const engine = await loadEngine();
  for (const seed of SEEDS) {
    const species = makeSpecies({ sideWeight: 0.5 });
    const plant = engine.createPlant(species, seed, [0.1]);
    const longest = [0, 0];
    for (let cycle = 0; cycle < 20; cycle++) {
      for (let i = 0; i < 30 * 6 && !plant.dead; i++) {
        feed(engine, plant, species, i < 20 * 6 ? 1 : 0.2, 1 / 6);
        const half = cycle < 10 ? 0 : 1;
        longest[half] = Math.max(longest[half], plant.symbols.length);
      }
      for (const { leaves, others } of plant.shoots) {
        const buds = others.filter((s) => s.kind === 'B').length;
        assert.ok(buds <= leaves.filter((l) => l.death === null).length, `seed ${seed}: buds outlive their leaves`);
        assert.ok(leaves.length > 0 || others.length > 0, `seed ${seed}: an empty shoot stayed`);
      }
    }
    assert.equal(plant.dead, false, `seed ${seed} died`);
    assert.ok(longest[1] < 300 && longest[1] < 1.3 * longest[0], `seed ${seed}: longest ${longest}`);
  }
});

test('createPlant and stepPlant reject amounts they cannot use', async () => {
  const engine = await loadEngine();
  const species = makeSpecies();
  assert.throws(() => engine.createPlant(species, 1, [0.01]), /energy 0.01 cannot pay the axiom/);
  assert.throws(() => engine.createPlant(species, 1, 0.1), /energy is 0.1/);
  assert.throws(() => engine.createPlant(species, 1, [-0.1]),
    /energy is \[-0.1\]; give 1 finite amounts of at least 0/);
  const plant = engine.createPlant(species, 1, [0.1]);
  assert.throws(() => engine.stepPlant(plant, species, [0], -1), /dt is -1/);
  assert.throws(() => engine.stepPlant(plant, species, [NaN], 1), /taken is \[NaN\]/);
  assert.throws(() => engine.stepPlant(plant, species, [], 1), /give 1 finite amounts/);
});
