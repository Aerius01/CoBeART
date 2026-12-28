// The grass species (GE4): its values with slider metadata, and the rules that build shoots, leaves and the ears that
// make its seeds, which are flowers to the engine and are not drawn (GF57). Pure module: no DOM, no WebGL.

import { BLADE_M, ELONGATION_AGE } from '../engine/blade.mjs';
import { validateSpecies } from '../engine/species.mjs';
import { M_PER_MM, checkValues, defaultsOf, group, presetsOf, rad, spread } from './values.mjs';

/** @typedef {import('../engine/species.mjs').Species} Species */
/** @typedef {import('../engine/species.mjs').PlantSymbol} PlantSymbol */

/**
 * @typedef {{
 *   root_uptake: number, root_upkeep: number, root_water: number, root_reach_mm: number, root_cost_power: number,
 *   leaf_water: number, photo_share: number, ear_water: number, water_reserve: number, seed_water: number,
 *   wilt_water_s: number, leaf_income: number, leaf_upkeep: number, ear_cost: number, ear_upkeep: number,
 *   energy_cap: number, seed_store: number, wilt_energy_s: number, wish: number, need_steepness: number,
 *   need_offset: number, need_min: number, seed_rate: number, seed_reserve_s: number, seed_range_mm: number,
 *   rate_base: number, rate_hunger: number, horizon_s: number, memory_s: number, water_value_min: number,
 *   energy_value_min: number, water_scarcity: number, energy_scarcity: number, recover_share: number,
 *   candidates: number, phyllochron_s: number, fade_s: number, shoot_lean_deg: number, leaf_rise_mm: number,
 *   ear_place: number, crown_spacing_mm: number
 * }} GrassValues  one number per GRASS_VALUES entry, keyed by `key`
 */

/** Energy is counted in full-size leaves: `leaf` is what one costs. @type {readonly Readonly<ValueSpec>[]} */
export const GRASS_VALUES = Object.freeze([
  ...group('water',
    ['root_uptake', 0.055, 0.001, 5, 0.001, 'water/s', 'most one root unit takes from the ground'],
    // Roots that use nothing would keep a leafless plant for ever.
    ['root_upkeep', 0.02, 0.005, 1, 0.005, 'leaf/s', 'energy one root unit uses to stay alive'],
    ['root_water', 0.0011, 0.0001, 0.2, 0.0001, 'water/s', 'water one root unit uses; more makes plants that have ' +
      'lost every leaf die earlier in a drought'],
    ['root_reach_mm', 56, 0, 400, 1, 'mm', 'how far from a plant its first root unit draws; n units reach sqrt(n) ' +
      'times as far'],
    ['root_cost_power', 3, 1, 10, 0.5, '', 'root unit n costs n to this power; more keeps root systems small'],
    ['leaf_water', 0.0075, 0.001, 0.2, 0.0005, 'water/s', 'water a full-size leaf uses, photosynthesis included'],
    ['photo_share', 0.6, 0, 1, 0.05, 'fraction', 'part of leaf_water that only photosynthesis uses; a plant short ' +
      'of water can save it'],
    ['ear_water', 0.0015, 0.0001, 0.2, 0.0001, 'water/s', 'water an ear uses; more makes ears go earlier in a ' +
      'drought, and fewer of them'],
    ['water_reserve', 0.1, 0.005, 0.5, 0.005, 'water', 'most water a plant stores'],
    ['seed_water', 0.02, 0.001, 0.2, 0.001, 'water', 'water a new plant takes from the ground to start with'],
    ['wilt_water_s', 1, 0.1, 10, 0.1, 's', 'time an organ without water takes to die, and a dropped one to wilt'],
  ),
  ...group('energy and light',
    ['leaf_income', 1.225, 0.1, 20, 0.005, 'leaf/s', 'energy a full-size leaf makes in full light'],
    ['leaf_upkeep', 0.07, 0, 2, 0.01, 'leaf/s', 'energy a full-size leaf uses to stay alive'],
    ['ear_cost', 6, 0.05, 20, 0.05, 'leaf', 'energy to build an ear, which makes the seeds and is not drawn'],
    ['ear_upkeep', 0.014, 0, 2, 0.001, 'leaf/s', 'energy an ear uses to stay alive, its seeds not included'],
    ['energy_cap', 20, 1, 100, 1, 'leaf', 'most energy a plant stores, at least seed_store; leaves make no more ' +
      'once it is full'],
    ['seed_store', 20, 0, 20, 0.1, 'leaf', 'energy a new plant starts with, and most of what a seed costs'],
    ['wilt_energy_s', 20, 1, 100, 1, 's', 'time an organ without energy takes to die'],
  ),
  ...group('reproduction',
    ['wish', 0.05, 0.001, 5, 0.001, 'seeds/s', 'seeds a plant wishes for per full-size leaf of living area; more ' +
      'gives more ears per leaf'],
    ['need_steepness', 8, 0.5, 30, 0.5, '', 'how suddenly the need for a further ear falls once the wish is met'],
    ['need_offset', 5, 0, 20, 0.5, '', 'how much of the wish must be met before the need falls: about offset over ' +
      'steepness of it'],
    ['need_min', 0, 0, 1, 0.01, 'fraction', 'need for a further ear that is always left'],
    ['seed_rate', 0.5, 0.005, 5, 0.005, 'seeds/s', 'most seeds an open ear makes'],
    ['seed_reserve_s', 2, 0, 20, 0.1, 's', 'upkeep a plant keeps back from its seeds, which it pays before new ' +
      'organs; more lets it grow first and seed later'],
    ['seed_range_mm', 1200, 100, 6000, 50, 'mm', 'how far from its plant a seed can land'],
  ),
  ...group('decisions',
    ['rate_base', 0.17, 0.01, 3, 0.01, '1/s', 'how little a plant cares for later yields; more keeps plants smaller'],
    ['rate_hunger', 0.1, 0, 2, 0.01, '1/s', 'how much more impatient a shortage makes a plant'],
    ['horizon_s', 3, 0.2, 20, 0.1, 's', 'how far ahead a plant looks when it judges its stores'],
    ['memory_s', 30, 0.5, 60, 0.5, 's', 'time over which prices are smoothed into the usual ones, by which a plant ' +
      'judges what to keep'],
    ['water_value_min', 0.02, 0, 1, 0.01, '', 'worth of water when there is plenty'],
    ['energy_value_min', 0.3, 0.01, 2, 0.01, '', 'worth of energy when there is plenty'],
    ['water_scarcity', 0.5, 0, 5, 0.1, '', 'how much extra a shortage of water weighs'],
    ['energy_scarcity', 0, 0, 5, 0.1, '', 'how much extra a shortage of energy weighs'],
    ['recover_share', 0.3, 0, 1, 0.05, 'fraction', 'part of its cost that a lost organ or bud gives back'],
    ['candidates', 3, 1, 8, 1, '', 'positions tried for each new leaf; more finds more light and grows taller', true],
  ),
  ...group('shape',
    ['phyllochron_s', 0.33, 0.05, 2, 0.01, 's', 'shortest time to build a leaf, and the pace at which leaves unfold'],
    ['fade_s', 1, 0.1, 5, 0.1, 's', 'time a dead organ takes to fade'],
    ['shoot_lean_deg', 25, 0, 90, 1, 'deg', 'lean of a shoot whose leaves have all died of shortage'],
    ['leaf_rise_mm', 6, 0, 20, 0.5, 'mm', 'sheath length added per leaf rank above 5, so that leaves climb'],
    ['ear_place', 4, 1, 12, 1, '', 'rank of the first leaf on a shoot in whose axil an ear can grow; below it only ' +
      'side shoots do', true],
    ['crown_spacing_mm', 6.5, 2, 20, 0.5, 'mm',
      'distance of a side shoot from its parent base; 1.5, 2, ... times this in later rounds'],
  ),
]);

/** The values that differ between the two presets; `standing` equals the defaults. */
export const GRASS_RATES = presetsOf(GRASS_VALUES, {
  root_uptake: 0.5, root_upkeep: 0.08, root_water: 0.03, leaf_water: 0.075, photo_share: 0, ear_water: 0.015,
  leaf_income: 8.75, leaf_upkeep: 0.5, ear_upkeep: 0.1, rate_base: 1, rate_hunger: 0.4, horizon_s: 1,
  phyllochron_s: 0.16,
});

/** Texture variants in the order of assets/organs/grass_leaf/variants.json. */
const VARIANTS = Object.freeze(['pointed', 'split_tip', 'frayed', 'torn']);

/** The renderer's reference leaf (dev/organ): the plateau sizes, and the age at which a leaf is full size. */
const REFERENCE = Object.freeze({ sheath_m: 0.08, blade_m: BLADE_M, elongation_age: ELONGATION_AGE, area_factor: 1 });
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
const SPLAY_RAD = rad(12);
const SPLAY_JITTER_RAD = rad(4);
const SPREAD_RAD = rad(50);
const SPREAD_JITTER_RAD = rad(15);
const AZIMUTH_JITTER_RAD = 0.45;
const ANGLE_JITTER_RAD = rad(5);
const BLADE_JITTER = 0.1;
const SHEATH_JITTER = 0.15;
/** Half the width of an ear, by which it shades. */
const EAR_RADIUS_M = 0.004;
/** How high above the ground an ear stands, and its lean and how far that varies. */
const EAR_HEIGHT_M = 0.18;
const EAR_SPLAY_RAD = 0.1;
const EAR_SPLAY_JITTER_RAD = 0.05;
/** Phyllochrons an ear takes until it makes seeds. */
const EAR_OPENING_AGE = 3;
/** The engine asks for it, but an ear has no colour. */
const EAR_COLOUR_AGE = 100;

/** @returns {GrassValues} every value at its default */
export function grassDefaults() {
  return /** @type {GrassValues} */ (defaultsOf(GRASS_VALUES));
}

/** Linear from rank 1 to RANK_PLATEAU, flat after. */
const rankValue = (rank, atRank1, atPlateau) =>
  atRank1 + (atPlateau - atRank1) * Math.min(1, Math.max(0, (rank - 1) / (RANK_PLATEAU - 1)));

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

/** What the bud of rank `rank` offers beside its side shoot: an ear, with which the tip of the shoot goes on (GF59). */
const ear = ({ rank, azimuth }) => ({
  action: 'ear',
  produce: (draw) => [{
    kind: 'F', rank, size: 1, azimuth, splay: EAR_SPLAY_RAD + spread(draw, EAR_SPLAY_JITTER_RAD),
    turn: 2 * Math.PI * draw(), stalk_m: EAR_HEIGHT_M, phase: draw(),
  }],
});

/**
 * The grass species with the given values. A plant may be stepped with another such species at any time.
 * @param {GrassValues} values
 * @returns {Species}
 * @throws {SpeciesError} naming the value and the fix
 */
export function createGrass(values) {
  checkValues('grass', GRASS_VALUES, values);
  const v = Object.freeze({ ...values });
  const leafRise_m = v.leaf_rise_mm * M_PER_MM;
  const spacing_m = v.crown_spacing_mm * M_PER_MM;
  return validateSpecies({
    name: 'grass',
    phyllochron_s: v.phyllochron_s,
    shoot_lean_deg: v.shoot_lean_deg,
    water: { reserve_max: v.water_reserve, wilt_s: v.wilt_water_s },
    roots: {
      uptake: v.root_uptake, upkeep: v.root_upkeep, water: v.root_water, reach_mm: v.root_reach_mm,
      cost_power: v.root_cost_power,
    },
    energy: { store_max: v.energy_cap, wilt_s: v.wilt_energy_s },
    seedling: { water: v.seed_water, energy: v.seed_store, leaf_area: leafArea(1, 0) },
    seeds: { range_mm: v.seed_range_mm },
    reproduction: {
      wish: v.wish, steepness: v.need_steepness, offset: v.need_offset, least: v.need_min, seed_rate: v.seed_rate,
      reserve_s: v.seed_reserve_s, memory_s: v.memory_s,
    },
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
      flower: {
        cost: v.ear_cost, flows: { water: v.ear_water, upkeep: v.ear_upkeep }, fade_s: v.fade_s,
        radius_m: EAR_RADIUS_M, opening_age: EAR_OPENING_AGE, colour_age: EAR_COLOUR_AGE, drawn: false,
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
      B: (bud, ctx) => (ctx.newestRank - bud.rank < TILLER_DELAY ? null :
        bud.rank < v.ear_place ? sideShoot(bud, ctx, spacing_m, leafRise_m) :
          [sideShoot(bud, ctx, spacing_m, leafRise_m), ear(bud)]),
    },
  });
}
