// The grass species (GE4): its values with slider metadata, and the rules that build shoots and leaves. Shape values
// are those of dev/lpy/grass.lpy. Pure module: no DOM, no WebGL.

import { SpeciesError, validateSpecies } from '../engine/species.mjs';

/** @typedef {import('../engine/species.mjs').Species} Species */
/** @typedef {import('../engine/species.mjs').PlantSymbol} PlantSymbol */

/**
 * @typedef {object} ValueSpec
 * @property {string} key
 * @property {number} default
 * @property {number} min
 * @property {number} max
 * @property {number} step
 * @property {string} unit
 * @property {string} description
 */

/**
 * @typedef {{
 *   absorb_max: number, upkeep: number, phyllochron_s: number, wilt_s: number, fade_s: number,
 *   transfer_share: number, shoot_lean_deg: number, reserve: number, leaf_cost: number, seed_energy: number,
 *   leaf_weight: number, side_weight: number, generation_factor: number
 * }} GrassValues  one number per GRASS_VALUES entry, keyed by `key`
 */

const value = (key, def, min, max, step, unit, description) =>
  Object.freeze({ key, default: def, min, max, step, unit, description });

/** @type {readonly Readonly<ValueSpec>[]} */
export const GRASS_VALUES = Object.freeze([
  value('absorb_max', 0.15, 0.01, 3, 0.01, 'E/s', 'most the plant takes from the ground'),
  value('upkeep', 0.15, 0.02, 3, 0.01, '1/s', 'upkeep per second and E of leaf; full size is absorb_max / upkeep'),
  value('phyllochron_s', 0.33, 0.05, 2, 0.01, 's', 'time between two leaves of a shoot'),
  value('wilt_s', 1, 0.1, 5, 0.1, 's', 'healthy to dead with nothing paid'),
  value('fade_s', 1, 0.1, 5, 0.1, 's', 'time a dead leaf takes to fade'),
  value('transfer_share', 0.3, 0, 1, 0.05, 'fraction', 'share of its cost a dying leaf passes on'),
  value('shoot_lean_deg', 25, 0, 90, 1, 'deg', 'lean of a shoot whose leaves are all dead'),
  value('reserve', 0.1, 0.02, 0.5, 0.005, 'E', 'most the plant stores; at least one full-size leaf'),
  value('leaf_cost', 0.05, 0.01, 0.2, 0.005, 'E', 'cost of a full-size leaf'),
  value('seed_energy', 0.02, 0.001, 0.2, 0.001, 'E', 'energy a new plant starts with; pays its first leaf'),
  value('leaf_weight', 1, 0.1, 5, 0.1, '', 'weight of the next leaf in the draw'),
  value('side_weight', 0.1, 0, 3, 0.01, '', 'weight of a side shoot off the main shoot'),
  value('generation_factor', 0.5, 0, 1, 0.05, 'x', 'side-shoot weight per shoot generation'),
]);

/** The values that differ between the two presets; `standing` equals the defaults (GE39). */
export const GRASS_RATES = Object.freeze({
  standing: Object.freeze({ absorb_max: 0.15, upkeep: 0.15, phyllochron_s: 0.33 }),
  walking: Object.freeze({ absorb_max: 1.5, upkeep: 1.5, phyllochron_s: 0.16 }),
});

/** What the grass's own symbols build, for readouts. */
export const GRASS_ACTIONS = Object.freeze({ A: 'leaf', B: 'side shoot' });

/** Texture variants in variants.json order. */
const VARIANTS = Object.freeze(['pointed', 'split_tip', 'frayed', 'torn']);
/** The renderer's reference leaf (dev/organ): the plateau sizes, and the age at which a leaf is full size. */
const REFERENCE = Object.freeze({ sheath_m: 0.08, blade_m: 0.2, elongation_age: 2 });
const RANK_PLATEAU = 5;
const BLADE_RANK1_M = 0.06;
const SHEATH_RANK1_M = 0.02;
const SIDE_SHOOT_SIZE = 0.9;
/** A bud offers once its shoot has this many leaves younger than the bud's own. */
const TILLER_DELAY = 3;
const CROWN_RADIUS_M = 0.004;
const rad = (deg) => (deg * Math.PI) / 180;
const SPLAY_RAD = rad(12);
const SPLAY_JITTER_RAD = rad(4);
const SPREAD_RAD = rad(50);
const SPREAD_JITTER_RAD = rad(15);
const AZIMUTH_JITTER_RAD = 0.45;
const ANGLE_JITTER_RAD = rad(5);
const BLADE_JITTER = 0.1;
const SHEATH_JITTER = 0.15;
/** Phyllochrons by which summed steps may fall short of one. */
const AGE_TOLERANCE = 1e-9;

/** @returns {GrassValues} every value at its default */
export function grassDefaults() {
  return /** @type {GrassValues} */ (Object.fromEntries(GRASS_VALUES.map((spec) => [spec.key, spec.default])));
}

/** Linear from rank 1 to RANK_PLATEAU, flat after. */
const rankValue = (rank, atRank1, atPlateau) =>
  atRank1 + (atPlateau - atRank1) * Math.min(1, Math.max(0, (rank - 1) / (RANK_PLATEAU - 1)));

/** A uniform number in [-half, half). */
const spread = (draw, half) => half * (2 * draw() - 1);

/** The angle in [-pi, pi]. */
const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

const generationSize = (order) => (order > 0 ? SIDE_SHOOT_SIZE : 1);

/** A leaf's size without jitter over the reference leaf's: what it costs and eats. */
const leafSize = (rank, order) =>
  (rankValue(rank, BLADE_RANK1_M, REFERENCE.blade_m) / REFERENCE.blade_m) * generationSize(order);

/** The leaf of rank `rank` on a shoot, its bud and the next apex. */
function leafWithBud(draw, rank, shoot) {
  const size = leafSize(rank, shoot.order);
  const azimuth = wrap(shoot.azimuth + (rank - 1) * Math.PI + spread(draw, AZIMUTH_JITTER_RAD));
  const leaf = {
    kind: 'L', rank, size, azimuth,
    angle_offset: spread(draw, ANGLE_JITTER_RAD),
    scale: size * (1 + spread(draw, BLADE_JITTER)),
    sheath_m: rankValue(rank, SHEATH_RANK1_M, REFERENCE.sheath_m) * generationSize(shoot.order) *
      (1 + spread(draw, SHEATH_JITTER)),
    phase: draw(),
    variant: Math.floor(draw() * VARIANTS.length),
  };
  return [leaf, { kind: 'B', rank, azimuth }, { kind: 'A', rank: rank + 1 }];
}

/** Throws unless `values` holds exactly the GRASS_VALUES keys, each finite, in range and not in conflict. */
function checkValues(values) {
  const fail = (field, problem) => {
    throw new SpeciesError('grass', field, problem);
  };
  if (values === null || typeof values !== 'object') {
    fail('values', `is ${String(values)}; give an object with one number per GRASS_VALUES key`);
  }
  for (const key of Object.keys(values)) {
    if (!GRASS_VALUES.some((spec) => spec.key === key)) {
      fail(key, `is not a grass value (given ${JSON.stringify(values[key])}); remove it`);
    }
  }
  for (const spec of GRASS_VALUES) {
    const given = values[spec.key];
    if (!Object.hasOwn(values, spec.key)) fail(spec.key, `is missing; the default is ${spec.default}`);
    if (!Number.isFinite(given) || given < spec.min || given > spec.max) {
      fail(spec.key, `is ${String(given)}; give a finite number from ${spec.min} to ${spec.max} ${spec.unit}`.trim());
    }
  }
  if (values.reserve < values.leaf_cost) {
    fail('reserve', `is ${values.reserve} E, below leaf_cost ${values.leaf_cost} E: a full-size leaf could never be ` +
      'built; raise reserve or lower leaf_cost');
  }
  const first = leafSize(1, 0) * values.leaf_cost;
  if (values.seed_energy < first) {
    fail('seed_energy', `is ${values.seed_energy} E, below the ${Number(first.toFixed(4))} E the first leaf costs at ` +
      `leaf_cost ${values.leaf_cost} E; raise seed_energy or lower leaf_cost`);
  }
}

/**
 * The grass species with the given values. A plant may be stepped with another such species at any time.
 * @param {GrassValues} values
 * @returns {Species}
 * @throws {SpeciesError} naming the value and the fix
 */
export function createGrass(values) {
  checkValues(values);
  const v = Object.freeze({ ...values });
  const cost = (rank, order) => [v.leaf_cost * leafSize(rank, order)];
  return validateSpecies({
    name: 'grass',
    resources: ['energy'],
    absorb_max: [v.absorb_max],
    reserve_max: [v.reserve],
    phyllochron_s: v.phyllochron_s,
    shoot_lean_deg: v.shoot_lean_deg,
    organs: {
      leaf: {
        cost: [v.leaf_cost],
        upkeep: [v.upkeep * v.leaf_cost],
        wilt_s: v.wilt_s,
        fade_s: v.fade_s,
        transfer_share: v.transfer_share,
        variants: [...VARIANTS],
        reference: { ...REFERENCE },
      },
    },
    axiom: () => ({
      action: 'germinate', weight: 1, cost: cost(1, 0),
      produce: (draw) => {
        const shoot = { kind: 'S', order: 0, base: [0, 0, 0], azimuth: spread(draw, Math.PI), splay: 0 };
        return [shoot, ...leafWithBud(draw, 1, shoot)];
      },
    }),
    rules: {
      A: ({ rank }, ctx) => (ctx.newestAge < 1 - AGE_TOLERANCE ? null : {
        action: GRASS_ACTIONS.A, weight: v.leaf_weight, cost: cost(rank, ctx.shoot.order),
        produce: (draw) => leafWithBud(draw, rank, ctx.shoot),
      }),
      B: ({ rank, azimuth }, ctx) => (ctx.newestRank - rank < TILLER_DELAY ? null : {
        action: GRASS_ACTIONS.B, weight: v.side_weight * v.generation_factor ** ctx.shoot.order,
        cost: cost(1, ctx.shoot.order + 1),
        produce: (draw) => {
          // The turn alternates between successive side shoots on the same side of the parent.
          const sign = Math.floor((rank - 1) / 2) % 2 === 0 ? 1 : -1;
          const turned = wrap(azimuth + sign * (SPREAD_RAD + spread(draw, SPREAD_JITTER_RAD)));
          const [x, y, z] = ctx.shoot.base;
          const shoot = {
            kind: 'S', order: ctx.shoot.order + 1,
            base: [x + CROWN_RADIUS_M * Math.cos(turned), y + CROWN_RADIUS_M * Math.sin(turned), z],
            azimuth: turned, splay: SPLAY_RAD + spread(draw, SPLAY_JITTER_RAD),
          };
          return [{ kind: '[' }, shoot, ...leafWithBud(draw, 1, shoot), { kind: ']' }];
        },
      }),
    },
  });
}
