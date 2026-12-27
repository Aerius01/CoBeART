// Glade parameter contract: metadata, frozen defaults and validation (BRIEF.md "Parameters").
// Pure module: no DOM, window or WebGL, so node --test can import it.
// sim/field.mjs must import only types from this module, or the two form an ES module cycle.
import { K_MAX, substeps } from './sim/field.mjs';
import { SPECIES, SPECIES_NAMES } from './species/index.mjs';

/**
 * Contract roles, a literal copy of contract/frame.schema.json $defs/role (the browser cannot read the contract).
 * @type {readonly Role[]}
 */
export const ROLES = Object.freeze([
  'left_hand', 'right_hand', 'head', 'chest_front', 'chest_back', 'left_foot', 'right_foot', 'stick',
]);

/**
 * @typedef {'number' | 'int' | 'enum'} ParamType
 * @typedef {'live' | 'structural'} ParamKind
 * @typedef {{
 *   key: string, type: ParamType, default: number | string,
 *   min: number | null, max: number | null, step: number | null,
 *   unit: string, kind: ParamKind, options?: readonly string[], description: string
 * }} ParamSpec
 * @typedef {'left_hand' | 'right_hand' | 'head' | 'chest_front' | 'chest_back' | 'left_foot' | 'right_foot' | 'stick'} Role
 * @typedef {{
 *   flower_share: number, foot_role: Role, h: number, R: number, water_input: number,
 *   foot_timeout_ms: number, water_cap: number,
 *   ground_half_life_s: number, D: number, D_spill: number, water_spawn_min: number, lambda_max: number,
 *   min_spacing_mm: number, plant_scale: number, size_jitter: number, extinction: number, wind_speed_mps: number,
 *   wind_direction_deg: number, gust_mps: number, dt: number, max_steps_per_frame: number, seed: number,
 *   grass: Readonly<import('./species/grass.mjs').GrassValues>,
 *   stock: Readonly<import('./species/stock.mjs').StockValues>
 * }} GladeParams  one value per PARAMS entry, keyed by `key`, plus the values of every species, keyed by its name
 * @typedef {{ x: readonly number[], y: readonly number[], z: readonly number[] }} Arena  arena bounds in mm
 */

/** Most cell updates (substeps x cells) one diffusion operator may cost per step, so no edit can freeze the page. */
export const MAX_CELL_SUBSTEPS = 2_000_000;

/** @type {(spec: ParamSpec) => Readonly<ParamSpec>} */
const param = (spec) => Object.freeze(spec);

/** One entry per parameter in the BRIEF.md table, the flowers' share first (the panel lists them so). */
export const PARAMS = Object.freeze([
  param({ key: 'flower_share', type: 'number', default: 0.3, min: 0, max: 1, step: 0.01, unit: 'fraction',
    kind: 'live', description: 'share of the flowers among the automatic seeds; the rest is grass' }),
  param({ key: 'foot_role', type: 'enum', default: 'right_hand', min: null, max: null, step: null, unit: '',
    kind: 'live', options: ROLES,
    description: 'tracked body that carries the water field (left_foot for live testing)' }),
  param({ key: 'h', type: 'int', default: 50, min: 10, max: 200, step: 5, unit: 'mm',
    kind: 'structural', description: 'cell size; must divide both arena spans' }),
  param({ key: 'R', type: 'number', default: 300, min: 50, max: 1000, step: 10, unit: 'mm',
    kind: 'live', description: 'foot field sphere radius' }),
  param({ key: 'water_input', type: 'number', default: 800, min: 1, max: 5000, step: 1, unit: 'water/s',
    kind: 'live', description: 'total water input of a foot at z = 0' }),
  param({ key: 'foot_timeout_ms', type: 'int', default: 200, min: 50, max: 2000, step: 10, unit: 'ms',
    kind: 'live', description: 'sighting age after which the foot is absent' }),
  param({ key: 'ground_half_life_s', type: 'number', default: 600, min: 1, max: 600, step: 1, unit: 's',
    kind: 'live', description: 'half-life of ground water, everywhere; the maximum 600 is slow, about 7% per minute' }),
  param({ key: 'water_cap', type: 'number', default: 400, min: 40, max: 4000, step: 10, unit: 'water/m²',
    kind: 'live', description: 'soft cap of the ground water; above it water spills outward' }),
  param({ key: 'D', type: 'number', default: 2500, min: 250, max: 25000, step: 50, unit: 'mm²/s',
    kind: 'live', description: 'background diffusion coefficient' }),
  param({ key: 'D_spill', type: 'number', default: 100000, min: 10000, max: 1000000, step: 1000, unit: 'mm²/s',
    kind: 'live', description: 'spill (excess above water_cap) diffusion coefficient' }),
  param({ key: 'water_spawn_min', type: 'number', default: 40, min: 1, max: 4000, step: 1, unit: 'water/m²',
    kind: 'live',
    description: 'spawn threshold; below water_cap, and ground at it must pay each species\' seed_water per cell' }),
  param({ key: 'lambda_max', type: 'number', default: 400, min: 1, max: 5000, step: 1, unit: 'spawns/(m²·s)',
    kind: 'live', description: 'rate of automatic seeds at water_cap, beside those of the plants' }),
  param({ key: 'min_spacing_mm', type: 'number', default: 75, min: 0, max: 400, step: 1, unit: 'mm',
    kind: 'live', description: 'minimum distance at which a new plant can take root' }),
  param({ key: 'plant_scale', type: 'number', default: 1, min: 0.1, max: 5, step: 0.01, unit: 'x real size',
    kind: 'live', description: 'plant size, 1 is real size' }),
  param({ key: 'size_jitter', type: 'number', default: 0.2, min: 0, max: 0.9, step: 0.01, unit: 'fraction',
    kind: 'live', description: 'per-plant size variation, size * (1 ± size_jitter)' }),
  param({ key: 'extinction', type: 'number', default: 1, min: 0, max: 3, step: 0.05, unit: '',
    kind: 'live', description: 'how strongly leaves and flowers shade what is below them' }),
  param({ key: 'wind_speed_mps', type: 'number', default: 2, min: 0, max: 20, step: 0.1, unit: 'm/s',
    kind: 'live', description: 'wind speed' }),
  param({ key: 'wind_direction_deg', type: 'number', default: 30, min: 0, max: 360, step: 1, unit: 'deg',
    kind: 'live', description: 'direction the wind blows toward, arena axes (0 = +x, 90 = +y)' }),
  param({ key: 'gust_mps', type: 'number', default: 4, min: 0, max: 30, step: 0.1, unit: 'm/s',
    kind: 'live', description: 'peak extra speed of the gusts' }),
  param({ key: 'dt', type: 'number', default: 1 / 60, min: 1 / 240, max: 1 / 15, step: 0.0001, unit: 's',
    kind: 'live', description: 'fixed simulation step' }),
  param({ key: 'max_steps_per_frame', type: 'int', default: 4, min: 1, max: 16, step: 1, unit: 'steps',
    kind: 'live', description: 'catch-up limit per display frame before owed time is dropped' }),
  param({ key: 'seed', type: 'int', default: 1, min: 0, max: 0xffffffff, step: 1, unit: '',
    kind: 'live', description: 'RNG seed, used at start and applied on reset (R)' }),
]);

const SPEC_BY_KEY = new Map(PARAMS.map((spec) => [spec.key, spec]));

/** Raised by validateParams; `param` names the offending parameter and `value` its value. */
export class GladeParamError extends Error {
  /**
   * @param {string} param
   * @param {unknown} value
   * @param {string} message
   */
  constructor(param, value, message) {
    super(`${param} = ${typeof value === 'string' ? JSON.stringify(value) : String(value)}: ${message}`);
    this.name = 'GladeParamError';
    /** @type {string} */
    this.param = param;
    /** @type {unknown} */
    this.value = value;
  }
}

/** @typedef {'walking' | 'standing'} PresetName */

/** The values of every species in a preset: its defaults with its rates. */
const presetSpecies = (name) => Object.fromEntries(Object.entries(SPECIES).map(
  ([species, { defaults, rates }]) => [species, Object.freeze({ ...defaults(), ...rates[name] })]));

const WALKING = Object.freeze(/** @type {GladeParams} */ (/** @type {unknown} */ ({
  ...Object.fromEntries(PARAMS.map((spec) => [spec.key, spec.default])), ...presetSpecies('walking'),
})));

/**
 * Operator-switched parameter sets (GL grill G40, G44): walking is the PARAMS defaults, standing overrides only what
 * differs. Both share every structural value, so a switch never resets the glade.
 * @type {Readonly<Record<PresetName, Readonly<GladeParams>>>}
 */
export const PRESETS = Object.freeze({
  walking: WALKING,
  standing: Object.freeze({
    ...WALKING, water_input: 3000, ground_half_life_s: 15, lambda_max: 40, ...presetSpecies('standing'),
  }),
});

/** @returns {Readonly<GladeParams>} the walking preset, every parameter at its default */
export function defaultParams() {
  return PRESETS.walking;
}

/**
 * The set a preset switch commits: `target` with the tracked body, the seed, the wind and every structural value kept
 * from `current`, so a switch never resets the glade or desyncs the grid from the params.
 * @param {Readonly<GladeParams>} target the preset set to switch to
 * @param {Readonly<GladeParams>} current the live params
 * @returns {Readonly<GladeParams>} a frozen copy; neither input is modified
 */
export function switchedParams(target, current) {
  const carried = ['foot_role', 'seed', 'wind_speed_mps', 'wind_direction_deg', 'gust_mps',
    ...PARAMS.filter((spec) => spec.kind === 'structural').map((spec) => spec.key)];
  return Object.freeze({ ...target, ...Object.fromEntries(carried.map((key) => [key, current[key]])) });
}

/**
 * @param {Readonly<ParamSpec>} spec
 * @param {unknown} value
 */
function checkEntry(spec, value) {
  const { key } = spec;
  if (spec.type === 'enum') {
    if (!spec.options?.includes(/** @type {string} */ (value))) {
      throw new GladeParamError(key, value, `must be one of ${spec.options?.join(', ')}`);
    }
    return;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new GladeParamError(key, value, 'must be a finite number');
  }
  if (spec.type === 'int' && !Number.isInteger(value)) {
    throw new GladeParamError(key, value, 'must be an integer');
  }
  if (value < /** @type {number} */ (spec.min) || value > /** @type {number} */ (spec.max)) {
    throw new GladeParamError(key, value, `must lie in [${spec.min}, ${spec.max}] ${spec.unit}`.trimEnd());
  }
}

const H_SPEC = /** @type {Readonly<ParamSpec> & { min: number, max: number, step: number }} */ (SPEC_BY_KEY.get('h'));

/**
 * Slider values of `h` (min + k * step) that divide both spans, nearest to `h` (up to two below and two above).
 * @param {number} h
 * @param {number} spanX
 * @param {number} spanY
 * @returns {number[]}
 */
function nearbyDivisors(h, spanX, spanY) {
  const valid = [];
  for (let c = H_SPEC.min; c <= H_SPEC.max; c += H_SPEC.step) {
    if (spanX % c === 0 && spanY % c === 0) valid.push(c);
  }
  return [...valid.filter((c) => c < h).slice(-2), ...valid.filter((c) => c > h).slice(0, 2)];
}

/**
 * Throws GladeParamError unless `p` holds exactly the PARAMS keys and the values of every species, each valid and all
 * cross rules satisfied. A value a species rejects throws its SpeciesError.
 * @param {Record<string, unknown>} p
 * @param {Arena} arena
 */
export function validateParams(p, arena) {
  if (p === null || typeof p !== 'object') {
    throw new GladeParamError('params', p, 'must be an object holding every Glade parameter');
  }
  for (const key of Object.keys(p)) {
    if (!Object.hasOwn(SPECIES, key) && !SPEC_BY_KEY.has(key)) {
      throw new GladeParamError(key, p[key], 'is not a Glade parameter; remove it');
    }
  }
  for (const spec of PARAMS) {
    if (!(spec.key in p)) {
      throw new GladeParamError(spec.key, undefined, `is missing; the default is ${JSON.stringify(spec.default)}`);
    }
    checkEntry(spec, p[spec.key]);
  }
  for (const [name, { create }] of Object.entries(SPECIES)) {
    if (!(name in p)) {
      throw new GladeParamError(name, undefined, `is missing; it holds the values of the ${name} species`);
    }
    create(/** @type {Record<string, number>} */ (p[name]));
  }

  const v = /** @type {GladeParams} */ (/** @type {unknown} */ (p));
  const spanX = arena.x[1] - arena.x[0];
  const spanY = arena.y[1] - arena.y[0];
  if (spanX % v.h !== 0 || spanY % v.h !== 0) {
    const nearby = nearbyDivisors(v.h, spanX, spanY);
    throw new GladeParamError('h', v.h, `must divide both arena spans (${spanX} x ${spanY} mm); ` +
      (nearby.length > 0 ? `nearby valid values: ${nearby.join(', ')}` : 'no value in range divides both spans'));
  }
  if (v.water_spawn_min >= v.water_cap) {
    throw new GladeParamError('water_spawn_min', v.water_spawn_min, `must be below water_cap (${v.water_cap})`);
  }
  const cellPayable = v.water_spawn_min * (v.h * v.h) / 1e6;
  for (const name of SPECIES_NAMES) {
    const seedWater = v[name].seed_water;
    if (cellPayable < seedWater) {
      throw new GladeParamError(`${name}.seed_water`, seedWater, 'exceeds what one cell at water_spawn_min can pay ' +
        `(water_spawn_min * h² = ${cellPayable} water); lower ${name}.seed_water or raise water_spawn_min or h`);
    }
  }
  const cells = (spanX / v.h) * (spanY / v.h);
  for (const key of /** @type {const} */ (['D', 'D_spill'])) {
    const work = substeps(v[key], v.dt, v.h) * cells;
    if (work > MAX_CELL_SUBSTEPS) {
      const fit = Math.floor(Math.floor(MAX_CELL_SUBSTEPS / cells) * K_MAX * v.h * v.h / v.dt);
      const lower = fit >= /** @type {number} */ (SPEC_BY_KEY.get(key)?.min) ? `lower ${key} to at most ${fit}, ` : '';
      throw new GladeParamError(key, v[key], `costs ${work} cell updates per step at h = ${v.h} mm and ` +
        `dt = ${v.dt} s (budget ${MAX_CELL_SUBSTEPS}); ${lower}raise h or lower dt`);
    }
  }
}
