// A species is a set of values and rules for what it may do where; no code names one. createSpecies checks them and
// adds what follows from them. Units: m, s, rad; leaf area and energy in full-size leaves (one costs 1 energy); water
// in the ground's unit. Pure module.

import { BLADE_M, MATURE_AGE } from '../engine/blade.mjs';

/** The leaf that areas and energy are counted in; `area_m2` is the flat outline of the drawn blade. */
export const FULL_LEAF = Object.freeze({ length_m: BLADE_M, width_m: 0.013, area_m2: 0.0014352 });

/** The largest `mind.choice`. With it a plant always takes its best option, leaving nothing to chance. */
export const STRICTEST_CHOICE = 1000;

/** @typedef {'leaf' | 'flower' | 'stem' | 'branch'} Action */
/** @typedef {{from: number, to?: number}} Places places on an axis, counted from 1; without `to` there is no limit */
/** @typedef {{main: Places | null, side: Places | null}} AxisRule for order 0 and for the other orders, null never */
/**
 * @typedef {object} Species
 * @property {string} name
 * @property {{length_m: number, width_m: number, angle_rad: number, income: number, upkeep: number, water: number,
 *   photo_share: number, cost: number, size: number, scale: number, area_factor: number, grown_s: number}} leaf
 *   flows and cost per full-size leaf of area; `angle_rad` is the `angle_offset` of bladePoints. Derived: `size` area
 *   in full-size leaves, `scale` and `area_factor` as bladePoints takes them, `grown_s` until the shape is final
 * @property {{length_m: number, tuft_length_m: number, tuft_pieces: number, resistance: number, cost: number,
 *   upkeep: number, water: number, righting: number, bend_rad: number, energy_resistance: number}} stem per m; the
 *   first `tuft_pieces` of the main axis are `tuft_length_m` long
 * @property {{cost: number, upkeep: number, water: number, radius_m: number, stalk_m: number, stalk_splay_rad: number,
 *   worth: number, seed_rate: number, open_s: number, opening_age: number}} flower derived: `opening_age`, `open_s`
 *   in phyllochrons
 * @property {{conductance: number, reach_m: number, cost: number, cost_power: number, upkeep: number, water: number,
 *   strength: number, wilt_s: number}} root per ring
 * @property {{wish: number, steepness: number, offset: number, cost: number, reserve_s: number, range_m: number}} seed
 * @property {{rate: number, hunger: number, horizon_s: number, memory_s: number, choice: number, energy_floor: number,
 *   water_floor: number, recover: number, start: number}} mind
 * @property {{build_s: number, ring_s: number, wilt_water_s: number, wilt_energy_s: number}} pace
 * @property {{base: number, per_ring: number, per_m: number}} store
 * @property {{leaf: AxisRule, flower: AxisRule, stem: AxisRule, branch: AxisRule & {above: number, most_order: number,
 *   splay_rad: readonly [number, number]}}} rules `above`: pieces that must stand above the bud on its axis; a piece of
 *   `most_order` or higher never branches; `splay_rad`: least and most, from the vertical
 */

export class SpeciesError extends Error {
  name = 'SpeciesError';
  /** Whether the value was refused by a check that takes whole numbers only. */
  needsWhole = false;
}

/** @typedef {(value: unknown, path: string, species: string) => unknown} Check returns a copy of a good value */

const fail = (species, path, value, fix, { needsWhole = false } = {}) => {
  const given = typeof value === 'number' ? String(value) : JSON.stringify(value);
  const error = new SpeciesError(`species "${species}": ${path} is ${given}; ${fix}`);
  error.needsWhole = needsWhole;
  throw error;
};

/** @returns {Check} */
const number = (least, most, { isAbove = false, isWhole = false } = {}) => (value, path, species) => {
  const isGood = Number.isFinite(value) && (isAbove ? value > least : value >= least) && value <= most &&
    (!isWhole || Number.isInteger(value));
  if (!isGood) {
    fail(species, path, value,
      `give a ${isWhole ? 'whole' : 'finite'} number ${isAbove ? 'above' : 'of at least'} ${least} ` +
      `and at most ${most}`, { needsWhole: isWhole });
  }
  return value;
};
const from0 = (most) => number(0, most);
const above0 = (most) => number(0, most, { isAbove: true });
const whole = (least, most) => number(least, most, { isWhole: true });

/**
 * @param {Record<string, Check>} checks
 * @param {string[]} [optional] keys that may be left out
 * @returns {Check}
 */
const object = (checks, optional = []) => (value, path, species) => {
  const at = (key) => (path === '' ? key : `${path}.${key}`);
  const expected = Object.keys(checks).join(', ');
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail(species, path, value, `give an object with ${expected}`);
  }
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(checks, key)) fail(species, at(key), value[key], `remove it; known here are ${expected}`);
  }
  const entries = Object.entries(checks)
    .filter(([key]) => Object.hasOwn(value, key) || !optional.includes(key))
    .map(([key, check]) => [key, check(value[key], at(key), species)]);
  return Object.freeze(Object.fromEntries(entries));
};

const placeRange = object({ from: whole(1, 1e6), to: whole(1, 1e6) }, ['to']);

/** @type {Check} */
const places = (value, path, species) => {
  if (value === null) return null;
  const range = placeRange(value, path, species);
  if (range.to !== undefined && range.from > range.to) {
    fail(species, `${path}.from`, range.from, `give at most \`to\`, which is ${range.to}`);
  }
  return range;
};

/** @type {Check} */
const splayRange = (value, path, species) => {
  if (!Array.isArray(value) || value.length !== 2) fail(species, path, value, 'give [least, most] in rad');
  const range = value.map((angle, i) => from0(Math.PI / 2)(angle, `${path}.${i}`, species));
  if (range[0] > range[1]) fail(species, `${path}.0`, range[0], `give at most the second angle, which is ${range[1]}`);
  return Object.freeze(range);
};

const axisRule = { main: places, side: places };

const checkSpecies = object({
  name: (value, path, species) => {
    if (typeof value !== 'string' || value === '') fail(species, path, value, 'give a non-empty string');
    return value;
  },
  leaf: object({
    length_m: above0(1), width_m: above0(0.1), angle_rad: number(-Math.PI / 2, Math.PI / 2), income: from0(100),
    upkeep: from0(100), water: above0(1), photo_share: from0(1), cost: above0(100),
  }),
  stem: object({
    length_m: above0(1), tuft_length_m: above0(1), tuft_pieces: whole(0, 100), resistance: from0(1e5),
    cost: above0(1000), upkeep: from0(100), water: from0(10), righting: from0(1), bend_rad: from0(Math.PI / 2),
    energy_resistance: from0(1e5),
  }),
  flower: object({
    cost: above0(100), upkeep: from0(100), water: above0(1), radius_m: above0(0.1), stalk_m: from0(0.5),
    stalk_splay_rad: from0(Math.PI / 2), worth: from0(100), seed_rate: from0(100), open_s: above0(1000),
  }),
  root: object({
    conductance: above0(100), reach_m: above0(10), cost: above0(1000), cost_power: from0(10), upkeep: from0(100),
    water: from0(10), strength: above0(1000), wilt_s: above0(1000),
  }),
  seed: object({
    wish: above0(100), steepness: above0(100), offset: from0(100), cost: above0(100), reserve_s: from0(1000),
    range_m: above0(10),
  }),
  mind: object({
    rate: above0(10), hunger: from0(10), horizon_s: above0(1000), memory_s: above0(1000), choice: from0(STRICTEST_CHOICE),
    energy_floor: from0(1), water_floor: from0(1), recover: from0(1), start: from0(1000),
  }),
  pace: object({ build_s: above0(100), ring_s: above0(100), wilt_water_s: above0(1000), wilt_energy_s: above0(1000) }),
  store: object({ base: from0(1000), per_ring: from0(1000), per_m: from0(1e5) }),
  rules: object({
    leaf: object(axisRule),
    flower: object(axisRule),
    stem: object(axisRule),
    branch: object({ ...axisRule, above: whole(0, 1000), most_order: whole(0, 100), splay_rad: splayRange }),
  }),
});

/** What createSpecies adds, by part. */
const DERIVED = Object.freeze({ leaf: ['size', 'scale', 'area_factor', 'grown_s'], flower: ['opening_age'] });

/**
 * @param {unknown} raw every value of a Species but the derived ones; not changed
 * @returns {Readonly<Species>} a frozen copy with the derived values
 * @throws {SpeciesError} naming the species, the dotted path, the value and the fix
 */
export function createSpecies(raw) {
  const checked = checkSpecies(raw, '', raw?.name ?? '?');
  const { leaf, flower, pace } = checked;
  const scale = leaf.length_m / FULL_LEAF.length_m;
  const width = leaf.width_m / FULL_LEAF.width_m;
  return Object.freeze({
    ...checked,
    leaf: Object.freeze({
      ...leaf, size: scale * width, scale, area_factor: width / scale, grown_s: MATURE_AGE * pace.build_s,
    }),
    flower: Object.freeze({ ...flower, opening_age: flower.open_s / pace.build_s }),
  });
}

const withoutDerived = (name, part) =>
  Object.fromEntries(Object.entries(part).filter(([key]) => !DERIVED[name]?.includes(key)));

/**
 * @param {Readonly<Species>} species
 * @param {Record<string, unknown>} parts the values to replace, by part; under `rules` by action and then by key, so a
 *   `main`, `side` or `splay_rad` is replaced whole
 * @returns {Readonly<Species>} checked and derived anew
 */
export function changeSpecies(species, parts) {
  const raw = Object.fromEntries(Object.entries(species).map(([name, part]) =>
    [name, typeof part === 'object' ? withoutDerived(name, part) : part]));
  for (const [name, change] of Object.entries(parts)) {
    if (name === 'rules') {
      raw.rules = { ...raw.rules };
      for (const [action, rule] of Object.entries(change)) raw.rules[action] = { ...raw.rules[action], ...rule };
    } else {
      raw[name] = typeof raw[name] === 'object' ? { ...raw[name], ...change } : change;
    }
  }
  return createSpecies(raw);
}

/** @typedef {'leaf' | 'flower'} OrganKind */

/** @param {Readonly<Species>} species @param {OrganKind} kind @returns {number} energy to build one */
export const organCost = ({ leaf, flower }, kind) => (kind === 'leaf' ? leaf.cost * leaf.size : flower.cost);

/** @param {Readonly<Species>} species @param {OrganKind} kind @returns {number} water per s, of a leaf that earns */
export const organWater = ({ leaf, flower }, kind) => (kind === 'leaf' ? leaf.water * leaf.size : flower.water);

/**
 * The only reader of the rules' ranges.
 * @param {Readonly<Species>} species
 * @param {Action} action
 * @param {number} order of the piece the organ sits on or the branch leaves from; for 'stem' of the new piece
 * @param {number} place of the same piece
 * @returns {boolean}
 */
export function allows(species, action, order, place) {
  if (!Object.hasOwn(species.rules, action)) {
    throw new Error(`allows: action is "${action}"; give leaf, flower, stem or branch`);
  }
  const range = species.rules[action][order === 0 ? 'main' : 'side'];
  return range !== null && place >= range.from && place <= (range.to ?? Infinity);
}
