// A small grass-like species and the drivers the engine tests share.

const loadEngine = async () => ({
  ...await import('../../public/worlds/glade/engine/species.mjs'),
  ...await import('../../public/worlds/glade/engine/plant.mjs'),
  ...await import('../../public/worlds/glade/engine/decision.mjs'),
  ...await import('../../public/worlds/glade/engine/pose.mjs'),
  ...await import('../../public/worlds/glade/engine/string.mjs'),
});

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

const sizeOfRank = (rank) => Math.min(1, 0.6 + 0.1 * (rank - 1));

function leafSymbol(draw, rank, size = sizeOfRank(rank)) {
  return {
    kind: 'L', rank, size, azimuth: (rank % 2) * Math.PI + draw() - 0.5, angle_offset: 0.2 * (draw() - 0.5),
    scale: size * (0.9 + 0.2 * draw()), sheath_m: 0.08 * size * (0.9 + 0.2 * draw()), phase: draw(),
    variant: Math.floor(draw() * 4),
  };
}

const shootSymbol = (order, base, azimuth, splay) => ({ kind: 'S', order, base, azimuth, splay });

/**
 * Apex `A` offers the next leaf a phyllochron after the newest; bud `B` offers a side shoot once its shoot has three
 * younger leaves. `values` replaces single species or leaf values.
 */
function makeSpecies(values = {}) {
  const {
    absorb = 0.15, upkeep = 0.0075, cost = 0.05, reserve = 0.1, phyllochron = 0.33, lean = 25, wilt = 2, fade = 1,
    share = 0.3, sideWeight = 0.1,
  } = values;
  const costOf = (size) => [cost * size];
  return {
    name: 'test grass', resources: ['energy'], absorb_max: [absorb], reserve_max: [reserve], phyllochron_s: phyllochron,
    shoot_lean_deg: lean,
    organs: {
      leaf: {
        cost: [cost], upkeep: [upkeep], wilt_s: wilt, fade_s: fade, transfer_share: share,
        variants: ['pointed', 'split_tip', 'frayed', 'torn'],
        reference: { sheath_m: 0.08, blade_m: 0.2, elongation_age: 2 },
      },
    },
    axiom: () => ({
      action: 'germinate', weight: 1, cost: costOf(sizeOfRank(1)),
      produce: (draw) => {
        const leaf = leafSymbol(draw, 1);
        return [shootSymbol(0, [0, 0, 0], 2 * Math.PI * draw(), 0), leaf,
          { kind: 'B', rank: 1, azimuth: leaf.azimuth }, { kind: 'A', rank: 2 }];
      },
    }),
    rules: {
      A: ({ rank }, ctx) => (ctx.time - ctx.newestBirth < ctx.species.phyllochron_s - 1e-9 ? null : {
        action: 'leaf', weight: 1, cost: costOf(sizeOfRank(rank)),
        produce: (draw) => {
          const leaf = leafSymbol(draw, rank);
          return [leaf, { kind: 'B', rank, azimuth: leaf.azimuth }, { kind: 'A', rank: rank + 1 }];
        },
      }),
      B: ({ rank, azimuth }, ctx) => (ctx.newestRank - rank < 3 ? null : {
        action: 'side shoot', weight: sideWeight * 0.5 ** ctx.shoot.order, cost: costOf(sizeOfRank(1)),
        produce: (draw) => {
          const [x, y, z] = ctx.shoot.base;
          const base = [x + 0.004 * Math.cos(azimuth), y + 0.004 * Math.sin(azimuth), z];
          const leaf = leafSymbol(draw, 1);
          return [{ kind: '[' }, shootSymbol(ctx.shoot.order + 1, base, azimuth, 0.2), leaf,
            { kind: 'B', rank: 1, azimuth: leaf.azimuth }, { kind: 'A', rank: 2 }, { kind: ']' }];
        },
      }),
    },
  };
}

/**
 * A species whose axiom is the given symbols and whose only rule is the apex of makeSpecies, for hand-made cases.
 * Leaves are written as {size}; they are born in string order.
 */
function fixedSpecies(symbols, values = {}) {
  const species = makeSpecies(values);
  const cost = symbols.reduce((sum, s) => sum + (s.kind === 'L' ? species.organs.leaf.cost[0] * s.size : 0), 0);
  species.reserve_max = [Math.max(species.reserve_max[0], cost)];
  species.axiom = () => ({
    action: 'fixed', weight: 1, cost: [cost],
    produce: (draw) => symbols.map((s) => (s.kind === 'L' ? leafSymbol(draw, 1, s.size) : s)),
  });
  return species;
}

/** One step taking `supply` times the demand; returns the step's result and what was taken. */
function feed(engine, plant, species, supply, dt) {
  const taken = engine.demand(plant, species, dt).map((d) => supply * d);
  return { ...engine.stepPlant(plant, species, taken, dt), taken };
}

/** `seconds` of steps at 6 Hz. */
function run(engine, plant, species, seconds, supply = 1, dt = 1 / 6) {
  for (let i = 0; i < Math.round(seconds / dt); i++) feed(engine, plant, species, supply, dt);
  return plant;
}

const allLeaves = (plant) => plant.shoots.flatMap((shoot) => shoot.leaves);
const livingLeaves = (plant) => allLeaves(plant).filter((leaf) => leaf.death === null);
const livingSize = (plant) => livingLeaves(plant).reduce((sum, leaf) => sum + leaf.size, 0);

module.exports = {
  SEEDS, loadEngine, makeSpecies, fixedSpecies, shootSymbol, feed, run, allLeaves, livingLeaves, livingSize,
};
