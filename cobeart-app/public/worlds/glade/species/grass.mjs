// The grass species (GE4): its values with slider metadata, and the rules that build shoots and leaves. Pure module:
// no DOM, no WebGL.

import { BLADE_M, ELONGATION_AGE } from '../engine/blade.mjs';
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
 * @property {'water' | 'energy and light' | 'decisions' | 'shape'} group
 * @property {boolean} integer whether it must be a whole number
 */

/**
 * @typedef {{
 *   root_uptake: number, root_upkeep: number, root_reach_mm: number, root_cost_power: number, leaf_water: number,
 *   photo_share: number, water_reserve: number, seed_water: number,
 *   wilt_water_s: number, leaf_income: number, leaf_upkeep: number, energy_cap: number, seed_store: number,
 *   wilt_energy_s: number, extinction: number, rate_base: number, rate_hunger: number, horizon_s: number,
 *   water_value_min: number, energy_value_min: number, water_scarcity: number, energy_scarcity: number,
 *   recover_share: number, candidates: number, seed_worth: number, seed_range_mm: number, phyllochron_s: number,
 *   fade_s: number, shoot_lean_deg: number, leaf_rise_mm: number, crown_spacing_mm: number
 * }} GrassValues  one number per GRASS_VALUES entry, keyed by `key`
 */

/** A group's entries from [key, default, min, max, step, unit, description, integer?]. */
const group = (name, ...entries) => entries.map(([key, def, min, max, step, unit, description, integer = false]) =>
  Object.freeze({ key, default: def, min, max, step, unit, description, group: name, integer }));

/** Energy is counted in full-size leaves: `leaf` is what one costs. @type {readonly Readonly<ValueSpec>[]} */
export const GRASS_VALUES = Object.freeze([
  ...group('water',
    ['root_uptake', 0.055, 0.001, 5, 0.001, 'water/s', 'most one root unit takes from the ground'],
    ['root_upkeep', 0.02, 0, 1, 0.005, 'leaf/s', 'energy one root unit uses to stay alive'],
    ['root_reach_mm', 56, 0, 400, 1, 'mm', 'how far from a plant its first root unit draws; n units reach sqrt(n) ' +
      'times as far'],
    ['root_cost_power', 3, 1, 10, 0.5, '', 'root unit n costs n to this power; more keeps root systems small'],
    ['leaf_water', 0.0075, 0.001, 0.2, 0.0005, 'water/s', 'water a full-size leaf uses, photosynthesis included'],
    ['photo_share', 0.6, 0, 1, 0.05, 'fraction', 'part of leaf_water that only photosynthesis uses; a plant short ' +
      'of water can save it'],
    ['water_reserve', 0.1, 0.005, 0.5, 0.005, 'water', 'most water a plant stores'],
    ['seed_water', 0.02, 0.001, 0.2, 0.001, 'water', 'water a new plant takes from the ground to start with'],
    ['wilt_water_s', 1, 0.1, 10, 0.1, 's', 'time a leaf without water takes to die, and a dropped leaf to wilt'],
  ),
  ...group('energy and light',
    ['leaf_income', 1.225, 0.1, 20, 0.005, 'leaf/s', 'energy a full-size leaf makes in full light'],
    ['leaf_upkeep', 0.07, 0, 2, 0.01, 'leaf/s', 'energy a full-size leaf uses to stay alive'],
    ['energy_cap', 20, 1, 100, 1, 'leaf', 'most energy a plant stores; leaves make no more once it is full'],
    ['seed_store', 2, 0, 20, 0.1, 'leaf', 'energy a new plant starts with; more gives a quicker start'],
    ['wilt_energy_s', 20, 1, 100, 1, 's', 'time a leaf without energy takes to die'],
    ['extinction', 1, 0, 3, 0.05, '', 'how strongly leaves shade what is below them'],
  ),
  ...group('decisions',
    ['rate_base', 0.17, 0.01, 3, 0.01, '1/s', 'how little a plant cares for later yields; more keeps plants smaller'],
    ['rate_hunger', 0.1, 0, 2, 0.01, '1/s', 'how much more impatient a shortage makes a plant'],
    ['horizon_s', 3, 0.2, 20, 0.1, 's', 'how far ahead a plant looks when it judges its stores'],
    ['water_value_min', 0.02, 0, 1, 0.01, '', 'worth of water when there is plenty'],
    ['energy_value_min', 0.3, 0.01, 2, 0.01, '', 'worth of energy when there is plenty'],
    ['water_scarcity', 0.5, 0, 5, 0.1, '', 'how much extra a shortage of water weighs'],
    ['energy_scarcity', 0, 0, 5, 0.1, '', 'how much extra a shortage of energy weighs'],
    ['recover_share', 0.3, 0, 1, 0.05, 'fraction', 'part of its cost that a lost leaf or bud gives back'],
    ['candidates', 3, 1, 8, 1, '', 'positions tried for each new leaf; more finds more light and grows taller', true],
    ['seed_worth', 3.6, 0, 20, 0.1, 'leaf', 'worth of a seed to its plant; more spreads the grass faster and keeps ' +
      'plants smaller, 0 stops plants seeding'],
    ['seed_range_mm', 1200, 100, 6000, 50, 'mm', 'how far from its plant a seed can land'],
  ),
  ...group('shape',
    ['phyllochron_s', 0.33, 0.05, 2, 0.01, 's', 'shortest time to build a leaf, and the pace at which leaves unfold'],
    ['fade_s', 1, 0.1, 5, 0.1, 's', 'time a dead leaf takes to fade'],
    ['shoot_lean_deg', 25, 0, 90, 1, 'deg', 'lean of a shoot whose leaves have all died of shortage'],
    ['leaf_rise_mm', 6, 0, 20, 0.5, 'mm', 'sheath length added per leaf rank above 5, so that leaves climb'],
    ['crown_spacing_mm', 6.5, 2, 20, 0.5, 'mm',
      'distance of a side shoot from its parent base; 1.5, 2, ... times this in later rounds'],
  ),
]);

const WALKING_RATES = Object.freeze({
  root_uptake: 0.5, root_upkeep: 0.08, leaf_water: 0.075, photo_share: 0, leaf_income: 8.75, leaf_upkeep: 0.5,
  rate_base: 1, rate_hunger: 0.4, horizon_s: 1, phyllochron_s: 0.16,
});

/** The values that differ between the two presets; `standing` equals the defaults (GE39). */
export const GRASS_RATES = Object.freeze({
  standing: Object.freeze(Object.fromEntries(
    Object.keys(WALKING_RATES).map((key) => [key, GRASS_VALUES.find((spec) => spec.key === key).default]),
  )),
  walking: WALKING_RATES,
});

/** Texture variants in variants.json order. */
const VARIANTS = Object.freeze(['pointed', 'split_tip', 'frayed', 'torn']);
/** The renderer's reference leaf (dev/organ): the plateau sizes, and the age at which a leaf is full size. */
const REFERENCE = Object.freeze({ sheath_m: 0.08, blade_m: BLADE_M, elongation_age: ELONGATION_AGE });
const RANK_PLATEAU = 5;
const BLADE_RANK1_M = 0.06;
const SHEATH_RANK1_M = 0.02;
const SIDE_SHOOT_SIZE = 0.9;
/** A bud offers once its shoot has this many leaves younger than the bud's own. */
const TILLER_DELAY = 3;
/** Bud ranks in a round of side shoots: on the main shoot their four directions, further out their two sides. */
const ROUND_RANKS_MAIN = 4;
const ROUND_RANKS_SIDE = 2;
/** A round stands this many crown spacings further out than the one before, so that its stems stay clear. */
const ROUND_STEP = 0.5;
const M_PER_MM = 0.001;
const rad = (deg) => (deg * Math.PI) / 180;
const SPLAY_RAD = rad(12);
const SPLAY_JITTER_RAD = rad(4);
const SPREAD_RAD = rad(50);
const SPREAD_JITTER_RAD = rad(15);
const AZIMUTH_JITTER_RAD = 0.45;
const ANGLE_JITTER_RAD = rad(5);
const BLADE_JITTER = 0.1;
const SHEATH_JITTER = 0.15;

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

/** A blade's length without jitter over the reference leaf's. */
const leafLength = (rank, order) =>
  (rankValue(rank, BLADE_RANK1_M, REFERENCE.blade_m) / REFERENCE.blade_m) * generationSize(order);

/** Cost and use follow the area, as light does; the jitter changes neither. */
const leafArea = (rank, order) => leafLength(rank, order) ** 2;

/** Ranks above the plateau: what drives a leaf's climb. */
const ranksPastPlateau = (rank) => Math.max(0, rank - RANK_PLATEAU);

/**
 * Where the side shoot of the bud of rank `rank` points. Off the main shoot it turns from its leaf, alternating
 * between successive side shoots on the same side of the parent. Further out the leaf's azimuth would lead back into
 * the clump, so it points away from the plant's origin instead, to one side and the other in turn.
 */
function sideShootAzimuth(draw, rank, budAzimuth, parent) {
  const turn = SPREAD_RAD + spread(draw, SPREAD_JITTER_RAD);
  if (parent.order === 0) return wrap(budAzimuth + (Math.floor((rank - 1) / 2) % 2 === 0 ? turn : -turn));
  const [x, y] = parent.base;
  return wrap(Math.atan2(y, x) + (rank % 2 === 1 ? turn : -turn));
}

/** The leaf of rank `rank` on a shoot, its bud and the next apex. */
function leafWithBud(draw, rank, shoot, leafRise_m) {
  const length = leafLength(rank, shoot.order);
  const azimuth = wrap(shoot.azimuth + (rank - 1) * Math.PI + spread(draw, AZIMUTH_JITTER_RAD));
  const leaf = {
    kind: 'L', rank, size: leafArea(rank, shoot.order), azimuth,
    angle_offset: spread(draw, ANGLE_JITTER_RAD),
    scale: length * (1 + spread(draw, BLADE_JITTER)),
    // The climb lifts each blade above the older ones; it does not change the size.
    sheath_m: (rankValue(rank, SHEATH_RANK1_M, REFERENCE.sheath_m) + leafRise_m * ranksPastPlateau(rank)) *
      generationSize(shoot.order) * (1 + spread(draw, SHEATH_JITTER)),
    phase: draw(),
    variant: Math.floor(draw() * VARIANTS.length),
  };
  return [leaf, { kind: 'B', rank, azimuth }, { kind: 'A', rank: rank + 1 }];
}

/** The offer of the bud of rank `rank`: a side shoot `spacing_m` or more from its parent's base. */
function sideShoot({ rank, azimuth }, ctx, spacing_m, leafRise_m) {
  return {
    action: 'side shoot',
    produce: (draw) => {
      const azimuth_rad = sideShootAzimuth(draw, rank, azimuth, ctx.shoot);
      const roundRanks = ctx.shoot.order === 0 ? ROUND_RANKS_MAIN : ROUND_RANKS_SIDE;
      const distance_m = spacing_m * (1 + ROUND_STEP * Math.floor((rank - 1) / roundRanks));
      const [x, y, z] = ctx.shoot.base;
      const shoot = {
        kind: 'S', order: ctx.shoot.order + 1,
        base: [x + distance_m * Math.cos(azimuth_rad), y + distance_m * Math.sin(azimuth_rad), z],
        azimuth: azimuth_rad, splay: SPLAY_RAD + spread(draw, SPLAY_JITTER_RAD),
      };
      return [{ kind: '[' }, shoot, ...leafWithBud(draw, 1, shoot, leafRise_m), { kind: ']' }];
    },
  };
}

/**
 * Throws unless `values` holds exactly the GRASS_VALUES keys, each finite, in range and whole where it must be, and a
 * new plant's energy fits its store.
 */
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
    if (spec.integer && !Number.isInteger(given)) {
      fail(spec.key, `is ${given}; give a whole number from ${spec.min} to ${spec.max}`);
    }
  }
  const { seed_store: seed, energy_cap: cap } = values;
  if (seed > cap) {
    const fix = `lower seed_store to ${cap} or raise energy_cap to ${seed}`;
    fail('seed_store', `is ${seed}, above energy_cap ${cap}; ${fix}`);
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
  const leafRise_m = v.leaf_rise_mm * M_PER_MM;
  const spacing_m = v.crown_spacing_mm * M_PER_MM;
  return validateSpecies({
    name: 'grass',
    phyllochron_s: v.phyllochron_s,
    shoot_lean_deg: v.shoot_lean_deg,
    extinction: v.extinction,
    water: { reserve_max: v.water_reserve, wilt_s: v.wilt_water_s },
    roots: { uptake: v.root_uptake, upkeep: v.root_upkeep, reach_mm: v.root_reach_mm, cost_power: v.root_cost_power },
    energy: { store_max: v.energy_cap, wilt_s: v.wilt_energy_s },
    seedling: { water: v.seed_water, energy: v.seed_store, leaf_area: leafArea(1, 0) },
    seeds: { worth: v.seed_worth, range_mm: v.seed_range_mm },
    decisions: {
      rates: { base: v.rate_base, hunger: v.rate_hunger },
      horizon_s: v.horizon_s,
      value_min: { water: v.water_value_min, energy: v.energy_value_min },
      scarcity: { water: v.water_scarcity, energy: v.energy_scarcity },
      recover_share: v.recover_share,
      candidates: v.candidates,
      leaf_size: 1,
    },
    organs: {
      leaf: {
        flows: {
          income: v.leaf_income, photoWater: v.leaf_water * v.photo_share, water: v.leaf_water * (1 - v.photo_share),
          upkeep: v.leaf_upkeep,
        },
        fade_s: v.fade_s,
        variants: [...VARIANTS],
        reference: { ...REFERENCE },
      },
    },
    axiom: () => ({
      action: 'germinate',
      produce: (draw) => {
        const shoot = { kind: 'S', order: 0, base: [0, 0, 0], azimuth: spread(draw, Math.PI), splay: 0 };
        return [shoot, ...leafWithBud(draw, 1, shoot, leafRise_m)];
      },
    }),
    rules: {
      A: ({ rank }, ctx) => ({ action: 'leaf', produce: (draw) => leafWithBud(draw, rank, ctx.shoot, leafRise_m) }),
      // The offer is made apart: a closure in the rule itself would take memory at every bud that is not yet due, and
      // buds are asked far more often than they offer.
      B: (bud, ctx) => (ctx.newestRank - bud.rank < TILLER_DELAY ? null : sideShoot(bud, ctx, spacing_m, leafRise_m)),
    },
  });
}
