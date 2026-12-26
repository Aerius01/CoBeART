// The Virginia stock, a flowering species (GF): its values with slider metadata, and the rules that build its tuft,
// stems, leaves and flowers. Pure module: no DOM, no WebGL.

import { BLADE_M, ELONGATION_AGE, SHEATH_M } from '../engine/blade.mjs';
import { SpeciesError, validateSpecies } from '../engine/species.mjs';

/** @typedef {import('../engine/species.mjs').Species} Species */
/** @typedef {import('../engine/species.mjs').PlantSymbol} PlantSymbol */
/** @typedef {import('../engine/species.mjs').ShootSymbol} ShootSymbol */

/**
 * @typedef {object} ValueSpec
 * @property {string} key
 * @property {number} default
 * @property {number} min
 * @property {number} max
 * @property {number} step
 * @property {string} unit
 * @property {string} description
 * @property {'water' | 'energy and light' | 'reproduction' | 'decisions' | 'shape'} group
 * @property {boolean} integer whether it must be a whole number
 */

/**
 * @typedef {{
 *   root_uptake: number, root_upkeep: number, root_reach_mm: number, root_cost_power: number, leaf_water: number,
 *   photo_share: number, flower_water: number, stem_water: number, water_reserve: number, seed_water: number,
 *   wilt_water_s: number, leaf_income: number, leaf_upkeep: number, flower_cost: number, flower_upkeep: number,
 *   stem_cost: number, stem_upkeep: number, energy_cap: number, seed_store: number, wilt_energy_s: number,
 *   extinction: number, wish: number, need_steepness: number, need_offset: number, need_min: number,
 *   seed_rate: number, seed_range_mm: number, rate_base: number, rate_hunger: number, horizon_s: number,
 *   memory_s: number, water_value_min: number, energy_value_min: number, water_scarcity: number,
 *   energy_scarcity: number, recover_share: number, candidates: number, phyllochron_s: number, fade_s: number,
 *   shoot_lean_deg: number, leaf_mm: number, tuft_leaves: number, stem_mm: number, stem_lean_deg: number,
 *   carry_ref: number, flower_mm: number, flower_tilt_deg: number, stalk_mm: number
 * }} StockValues  one number per STOCK_VALUES entry, keyed by `key`
 */

/** A group's entries from [key, default, min, max, step, unit, description, integer?]. */
const group = (name, ...entries) => entries.map(([key, def, min, max, step, unit, description, integer = false]) =>
  Object.freeze({ key, default: def, min, max, step, unit, description, group: name, integer }));

/**
 * Energy is counted in full-size leaves of the grass: `leaf` is what one costs. A leaf of this species has the area,
 * cost and flows of its share of one, (leaf_mm / 200) squared. @type {readonly Readonly<ValueSpec>[]}
 */
export const STOCK_VALUES = Object.freeze([
  ...group('water',
    ['root_uptake', 0.0625, 0.001, 5, 0.0005, 'water/s', 'most one root unit takes from the ground'],
    ['root_upkeep', 0.02, 0, 1, 0.005, 'leaf/s', 'energy one root unit uses to stay alive'],
    ['root_reach_mm', 56, 0, 400, 1, 'mm', 'how far from a plant its first root unit draws; n units reach sqrt(n) ' +
      'times as far'],
    ['root_cost_power', 3, 1, 10, 0.5, '', 'root unit n costs n to this power; more keeps root systems small'],
    ['leaf_water', 0.0075, 0.001, 0.2, 0.0005, 'water/s', 'water leaves use per full-size leaf of area, ' +
      'photosynthesis included'],
    ['photo_share', 0.6, 0, 1, 0.05, 'fraction', 'part of leaf_water that only photosynthesis uses; a plant short ' +
      'of water can save it'],
    ['flower_water', 0.0085, 0.0005, 0.2, 0.00025, 'water/s', 'water a flower uses; more makes flowers go earlier ' +
      'in a drought, and fewer of them'],
    ['stem_water', 0.0002, 0.0001, 0.02, 0.0001, 'water/s', 'water a stem piece of full size uses'],
    ['water_reserve', 0.1, 0.005, 0.5, 0.005, 'water', 'most water a plant stores'],
    ['seed_water', 0.02, 0.001, 0.2, 0.001, 'water', 'water a new plant takes from the ground to start with'],
    ['wilt_water_s', 1, 0.1, 10, 0.1, 's', 'time an organ without water takes to die, and a dropped one to wilt'],
  ),
  ...group('energy and light',
    ['leaf_income', 1.225, 0.1, 20, 0.005, 'leaf/s', 'energy a full-size leaf makes in full light'],
    ['leaf_upkeep', 0.07, 0, 2, 0.01, 'leaf/s', 'energy a full-size leaf uses to stay alive'],
    ['flower_cost', 1, 0.05, 20, 0.05, 'leaf', 'energy to build a flower'],
    ['flower_upkeep', 0.0375, 0, 2, 0.0025, 'leaf/s', 'energy a flower uses to stay alive, its seeds not included'],
    ['stem_cost', 1.2, 0.05, 10, 0.05, 'leaf', 'energy to build a stem piece of full size; more keeps plants low ' +
      'and rare long stems shorter'],
    ['stem_upkeep', 0.003, 0, 1, 0.001, 'leaf/s', 'energy a stem piece of full size uses to stay alive'],
    ['energy_cap', 20, 1, 100, 1, 'leaf', 'most energy a plant stores; leaves make no more once it is full'],
    ['seed_store', 0.75, 0, 20, 0.05, 'leaf', 'energy a new plant starts with, and most of what a seed costs'],
    ['wilt_energy_s', 20, 1, 100, 1, 's', 'time an organ without energy takes to die'],
    ['extinction', 1, 0, 3, 0.05, '', 'how strongly leaves and flowers shade what is below them'],
  ),
  ...group('reproduction',
    ['wish', 0.5, 0.01, 20, 0.01, 'seeds/s', 'seeds a plant wishes for per full-size leaf of living area; more ' +
      'gives more flowers per leaf'],
    ['need_steepness', 8, 0.5, 30, 0.5, '', 'how suddenly the need for a further flower falls once the wish is met'],
    ['need_offset', 5, 0, 20, 0.5, '', 'how much of the wish must be met before the need falls: about offset over ' +
      'steepness of it'],
    ['need_min', 0, 0, 1, 0.01, 'fraction', 'need for a further flower that is always left'],
    ['seed_rate', 0.1, 0.005, 5, 0.005, 'seeds/s', 'most seeds an open flower makes'],
    ['seed_range_mm', 1200, 100, 6000, 50, 'mm', 'how far from its plant a seed can land'],
  ),
  ...group('decisions',
    ['rate_base', 0.18, 0.01, 3, 0.01, '1/s', 'how little a plant cares for later yields; more keeps plants smaller'],
    ['rate_hunger', 0.1, 0, 2, 0.01, '1/s', 'how much more impatient a shortage makes a plant'],
    ['horizon_s', 3, 0.2, 20, 0.1, 's', 'how far ahead a plant looks when it judges its stores, and the upkeep it ' +
      'keeps back from its seeds'],
    ['memory_s', 15, 0.5, 60, 0.5, 's', 'time over which prices are smoothed into the usual ones, by which a plant ' +
      'judges what to keep'],
    ['water_value_min', 0.02, 0, 1, 0.01, '', 'worth of water when there is plenty'],
    ['energy_value_min', 0.3, 0.01, 2, 0.01, '', 'worth of energy when there is plenty'],
    ['water_scarcity', 0.5, 0, 5, 0.1, '', 'how much extra a shortage of water weighs'],
    ['energy_scarcity', 0, 0, 5, 0.1, '', 'how much extra a shortage of energy weighs'],
    ['recover_share', 0.3, 0, 1, 0.05, 'fraction', 'part of its cost that a lost organ or bud gives back'],
    ['candidates', 3, 1, 8, 1, '', 'positions tried for each new organ; more finds more light', true],
  ),
  ...group('shape',
    ['phyllochron_s', 0.33, 0.05, 2, 0.01, 's', 'shortest time to build an organ, and the pace at which they unfold'],
    ['fade_s', 1, 0.1, 5, 0.1, 's', 'time a dead organ takes to fade'],
    ['shoot_lean_deg', 25, 0, 90, 1, 'deg', 'lean of a shoot whose leaves have all died of shortage'],
    ['leaf_mm', 80, 20, 200, 5, 'mm', 'length of a full-grown tuft leaf; its cost and flows follow its area'],
    ['tuft_leaves', 3, 1, 12, 1, '', 'younger leaves a tuft leaf must have before a stem can grow from its axil', true],
    ['stem_mm', 30, 5, 100, 1, 'mm', 'mean length of a stem piece'],
    ['stem_lean_deg', 40, 0, 60, 1, 'deg', 'mean lean of the stems of the tuft from upright; side stems lean more'],
    ['carry_ref', 8, 1, 30, 1, '', 'place on a stem, counted from the ground, from which on a piece has full size; ' +
      'before it size and cost grow with the square of the place'],
    ['flower_mm', 50, 10, 100, 1, 'mm', 'width of an open flower, which is also what shades'],
    ['flower_tilt_deg', 25, 0, 90, 1, 'deg', 'most a flower is tilted at random from the direction of its stem'],
    ['stalk_mm', 6, 0, 30, 0.5, 'mm', 'length of the stalk of a flower'],
  ),
]);

const WALKING_RATES = Object.freeze({
  root_uptake: 0.5, root_upkeep: 0.08, leaf_water: 0.075, photo_share: 0, flower_water: 0.0625, stem_water: 0.002,
  leaf_income: 8.75, leaf_upkeep: 0.5, flower_upkeep: 0.27, stem_upkeep: 0.02, wish: 3.5, seed_rate: 0.7,
  rate_base: 1, rate_hunger: 0.4, horizon_s: 1, phyllochron_s: 0.16,
});

/** The values that differ between the two presets; `standing` equals the defaults. */
export const STOCK_RATES = Object.freeze({
  standing: Object.freeze(Object.fromEntries(
    Object.keys(WALKING_RATES).map((key) => [key, STOCK_VALUES.find((spec) => spec.key === key).default]),
  )),
  walking: WALKING_RATES,
});

/** Texture variants in variants.json order: those of the grass, until the species has its own (Phase 3). */
const VARIANTS = Object.freeze(['pointed', 'split_tip', 'frayed', 'torn']);
const M_PER_MM = 0.001;
const rad = (deg) => (deg * Math.PI) / 180;
/** The angle between leaves that follow each other. */
const GOLDEN_RAD = rad(137.5);

/** Length of tuft leaf 1 over that of a full one, and what each further leaf adds. */
const FIRST_LEAF = 0.7;
const LEAF_GAIN = 0.1;
const STEM_LEAF = 0.8;
const SHORT_SHEATH_M = 0.004;
const LEAF_ANGLE_RAD = 0.35;
const LEAF_ANGLE_JITTER_RAD = 0.15;
const LEAF_LENGTH_JITTER = 0.1;
const TUFT_AZIMUTH_JITTER_RAD = 0.3;

const STEM_THICKNESS_M = 0.0015;
/** How far from the middle of its shoot a stem starts. */
const STEM_OFFSET_M = 0.003;
const STEM_LENGTH_JITTER = 0.2;
const STEM_AZIMUTH_JITTER_RAD = 0.8;
/** Share of its mean by which the lean of a stem varies. */
const STEM_LEAN_JITTER = 0.5;
/** Lean of a side stem over that of a stem of the tuft. */
const SIDE_LEAN = 1.3;
/** How far a piece turns from the one below it, and how much of the lean is left after each. */
const BEND_AZIMUTH_RAD = 0.7;
const BEND_SPLAY_RAD = 0.35;
const RIGHTING = 0.95;
/** Largest lean of a piece: none lies on the ground. */
const MAX_SPLAY_RAD = 1.3;
/** The cost of a piece follows this power of its place from the ground, as it carries what stands above (GF31). */
const CARRY_POWER = 2;

/** Phyllochrons a flower takes from bud to fully open, and a stem piece to its full length. */
const OPENING_AGE = 3;
const STEM_ELONGATION_AGE = 2;

/** @returns {StockValues} every value at its default */
export function stockDefaults() {
  return /** @type {StockValues} */ (Object.fromEntries(STOCK_VALUES.map((spec) => [spec.key, spec.default])));
}

/** A uniform number in [-half, half). */
const spread = (draw, half) => half * (2 * draw() - 1);

/** Length of the tuft leaf of rank `rank` in reference leaves. */
const tuftLength = (rank, { leaf_mm: full }) =>
  (Math.min(1, FIRST_LEAF + LEAF_GAIN * (rank - 1)) * full * M_PER_MM) / BLADE_M;

/** A leaf `length` reference leaves long. Cost and use follow the area, as light does; the jitter changes neither. */
const leafOf = (draw, rank, azimuth, length) => ({
  kind: 'L', rank, size: length ** 2, azimuth,
  angle_offset: LEAF_ANGLE_RAD + spread(draw, LEAF_ANGLE_JITTER_RAD),
  scale: length * (1 + spread(draw, LEAF_LENGTH_JITTER)),
  sheath_m: SHORT_SHEATH_M,
  phase: draw(),
  variant: Math.floor(draw() * VARIANTS.length),
});

/** The tuft leaf of rank `rank`, its bud and the next tip. */
function tuftLeaf(draw, rank, azimuth, values) {
  return [
    leafOf(draw, rank, azimuth, tuftLength(rank, values)),
    { kind: 'B', rank, azimuth },
    { kind: 'A', rank: rank + 1, azimuth: azimuth + GOLDEN_RAD },
  ];
}

/** A stem piece at place `rank` from the ground, and the site at its end, which knows the direction it grew in. */
function pieceWithSite(draw, rank, azimuth, splay, { stem_mm: length, carry_ref: full }) {
  return [
    {
      kind: 'T', length_m: length * M_PER_MM * (1 + spread(draw, STEM_LENGTH_JITTER)), thickness_m: STEM_THICKNESS_M,
      azimuth, splay, size: Math.min(1, rank / full) ** CARRY_POWER,
    },
    { kind: 'C', rank, azimuth, splay },
  ];
}

/**
 * A new stem as a side shoot of `on`, from the axil of a leaf that points to `leafAzimuth`: its first piece, at place
 * `rank` from the ground, and the site at its end.
 */
function newStem(draw, on, leafAzimuth, rank, lean_deg, values) {
  const azimuth = leafAzimuth + spread(draw, STEM_AZIMUTH_JITTER_RAD);
  const splay = Math.min(MAX_SPLAY_RAD, rad(lean_deg) * (1 + spread(draw, STEM_LEAN_JITTER)));
  const [x, y, z] = on.base;
  const shoot = {
    kind: 'S', order: on.order + 1,
    base: [x + STEM_OFFSET_M * Math.cos(leafAzimuth), y + STEM_OFFSET_M * Math.sin(leafAzimuth), z],
    azimuth, splay,
  };
  return [{ kind: '[' }, shoot, ...pieceWithSite(draw, rank, azimuth, splay, values), { kind: ']' }];
}

/**
 * A direction drawn evenly from the cap of `most` rad around the one given. One that would point below the horizontal
 * is raised to it, as the engine takes no flower that faces down.
 * @returns {{azimuth: number, splay: number}}
 */
function tiltedFrom(draw, { azimuth, splay }, most) {
  // Even over the cap: the height above its middle is, so its cosine is drawn and not the angle.
  const along = 1 - draw() * (1 - Math.cos(most));
  const off = Math.sqrt(1 - along * along);
  const turn = 2 * Math.PI * draw();
  // In the plane of the stem: x outwards, z up; y to the side.
  const outward = along * Math.sin(splay) + off * Math.cos(turn) * Math.cos(splay);
  const up = along * Math.cos(splay) - off * Math.cos(turn) * Math.sin(splay);
  const side = off * Math.sin(turn);
  return { azimuth: azimuth + Math.atan2(side, outward), splay: Math.acos(Math.min(1, Math.max(0, up))) };
}

/** A flower on the end of the stem that `site` ends. */
function flowerOn(draw, site, { flower_tilt_deg: tilt, stalk_mm: stalk }) {
  return {
    kind: 'F', rank: site.rank, size: 1, ...tiltedFrom(draw, site, rad(tilt)), turn: 2 * Math.PI * draw(),
    stalk_m: stalk * M_PER_MM, phase: draw(),
  };
}

/** What the end of a stem piece may become: a leaf, with a bud in its axil and the next tip, or a flower (GF29). */
const siteOffers = (site, values) => [
  {
    action: 'leaf',
    produce: (draw) => {
      const { rank, azimuth, splay } = site;
      const leafAzimuth = azimuth + GOLDEN_RAD * rank;
      return [
        leafOf(draw, rank, leafAzimuth, (STEM_LEAF * values.leaf_mm * M_PER_MM) / BLADE_M),
        { kind: 'K', rank, azimuth: leafAzimuth },
        { kind: 'P', rank: rank + 1, azimuth, splay },
      ];
    },
  },
  { action: 'flower', produce: (draw) => [flowerOn(draw, site, values)] },
];

/** The offer of a stem's tip: a further piece, turned a little from the one below. */
const longerStem = ({ rank, azimuth, splay }, values) => ({
  action: 'longer stem',
  produce: (draw) => pieceWithSite(draw, rank, azimuth + spread(draw, BEND_AZIMUTH_RAD),
    Math.min(MAX_SPLAY_RAD, Math.max(0, splay * RIGHTING + spread(draw, BEND_SPLAY_RAD))), values),
});

/** The offer of a bud: a stem that starts at place `rank` from the ground. */
const stemFrom = (action, { azimuth }, on, rank, lean_deg, values) => ({
  action, produce: (draw) => newStem(draw, on, azimuth, rank, lean_deg, values),
});

/**
 * Throws unless `values` holds exactly the STOCK_VALUES keys, each finite, in range and whole where it must be, and a
 * new plant's energy fits its store.
 */
function checkValues(values) {
  const fail = (field, problem) => {
    throw new SpeciesError('stock', field, problem);
  };
  if (values === null || typeof values !== 'object') {
    fail('values', `is ${String(values)}; give an object with one number per STOCK_VALUES key`);
  }
  for (const key of Object.keys(values)) {
    if (!STOCK_VALUES.some((spec) => spec.key === key)) {
      fail(key, `is not a value of the stock (given ${JSON.stringify(values[key])}); remove it`);
    }
  }
  for (const spec of STOCK_VALUES) {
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
    fail('seed_store', `is ${seed}, above energy_cap ${cap}; lower seed_store to ${cap} or raise energy_cap to ` +
      `${seed}`);
  }
}

/**
 * The stock with the given values. A plant may be stepped with another such species at any time.
 * @param {StockValues} values
 * @returns {Species}
 * @throws {SpeciesError} naming the value and the fix
 */
export function createStock(values) {
  checkValues(values);
  const v = Object.freeze({ ...values });
  return validateSpecies({
    name: 'stock',
    phyllochron_s: v.phyllochron_s,
    shoot_lean_deg: v.shoot_lean_deg,
    extinction: v.extinction,
    water: { reserve_max: v.water_reserve, wilt_s: v.wilt_water_s },
    roots: { uptake: v.root_uptake, upkeep: v.root_upkeep, reach_mm: v.root_reach_mm, cost_power: v.root_cost_power },
    energy: { store_max: v.energy_cap, wilt_s: v.wilt_energy_s },
    seedling: { water: v.seed_water, energy: v.seed_store, leaf_area: tuftLength(1, v) ** 2 },
    seeds: { range_mm: v.seed_range_mm },
    reproduction: {
      wish: v.wish, steepness: v.need_steepness, offset: v.need_offset, least: v.need_min, seed_rate: v.seed_rate,
      memory_s: v.memory_s,
    },
    decisions: {
      rates: { base: v.rate_base, hunger: v.rate_hunger },
      horizon_s: v.horizon_s,
      value_min: { water: v.water_value_min, energy: v.energy_value_min },
      scarcity: { water: v.water_scarcity, energy: v.energy_scarcity },
      recover_share: v.recover_share,
      candidates: v.candidates,
      leaf_size: ((v.leaf_mm * M_PER_MM) / BLADE_M) ** 2,
    },
    organs: {
      leaf: {
        flows: {
          income: v.leaf_income, photoWater: v.leaf_water * v.photo_share, water: v.leaf_water * (1 - v.photo_share),
          upkeep: v.leaf_upkeep,
        },
        fade_s: v.fade_s,
        variants: [...VARIANTS],
        reference: { sheath_m: SHEATH_M, blade_m: BLADE_M, elongation_age: ELONGATION_AGE },
      },
      flower: {
        cost: v.flower_cost, flows: { water: v.flower_water, upkeep: v.flower_upkeep }, fade_s: v.fade_s,
        radius_m: 0.5 * v.flower_mm * M_PER_MM, opening_age: OPENING_AGE,
      },
      stem: {
        cost: v.stem_cost, flows: { water: v.stem_water, upkeep: v.stem_upkeep }, fade_s: v.fade_s,
        elongation_age: STEM_ELONGATION_AGE,
      },
    },
    axiom: () => ({
      action: 'germinate',
      produce: (draw) => {
        const azimuth = spread(draw, Math.PI);
        return [{ kind: 'S', order: 0, base: [0, 0, 0], azimuth, splay: 0 }, ...tuftLeaf(draw, 1, azimuth, v)];
      },
    }),
    // Tuft: A tip, B bud. Stem: C site at the end of a piece, K bud of a stem leaf, P tip after one.
    rules: {
      A: ({ rank, azimuth }) => ({
        action: 'tuft leaf',
        produce: (draw) => tuftLeaf(draw, rank, azimuth + spread(draw, TUFT_AZIMUTH_JITTER_RAD), v),
      }),
      B: (bud, { shoot, newestRank }) =>
        (newestRank - bud.rank < v.tuft_leaves ? null : stemFrom('stem', bud, shoot, 1, v.stem_lean_deg, v)),
      C: (site) => siteOffers(site, v),
      K: (bud, { shoot, newestRank }) => (newestRank <= bud.rank ? null :
        stemFrom('side stem', bud, shoot, bud.rank + 1, SIDE_LEAN * v.stem_lean_deg, v)),
      P: (tip) => longerStem(tip, v),
    },
  });
}
