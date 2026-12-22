// Per-plant wind state and instance values of the live grass (BRIEF.md "Rendering"). Pure module: no DOM or WebGL,
// so node --test can import it. The functions that take a field mutate only that field.
import { GRASS_INSTANCE_FLOATS } from './renderer.mjs';
import { stagePair } from './vat-textures.mjs';
import { mulberry32, stepPlants } from './wind.mjs';

/** Wind values that are not parameters (GG12): the settings of dev/grass-demo.html. */
export const GRASS_WIND = Object.freeze({
  gust_scale_mm: 1500,
  gust_travel_mps: 3,
  max_lean_deg: 60,
  speed_ref_mps: 8,
  spring_hz: 0.9,
  damping: 0.25,
  leaf_bend_deg: 35,
  leaf_sway_hz: 1.3,
  flutter_deg: 12,
  flutter_hz: 3,
  flip_start_mps: 7,
  flip_end_mps: 12,
  dry_wind_response: 0.3,
});

/** Longest wind step in s, so a stalled frame cannot throw the springs. */
export const WIND_MAX_DT_S = 1 / 30;

/**
 * Time in s for the wind to fade fully in or out. The shader poses the leaves directly from the current wind, without a
 * spring, so a wind switched in one step would snap every leaf.
 */
export const WIND_FADE_S = 1;
/** Rounding residue of the summed fade steps that still counts as having arrived. */
const WIND_GAIN_EPSILON = 1e-9;

const INITIAL_CAPACITY = 1024;
const FREQ_MIN = 0.85;
const FREQ_RANGE = 0.3;
const MM_PER_M = 1000;

/**
 * The live plants in the pool's order (ascending id), as stepPlants' PlantField plus what stays constant for a
 * plant's life and the packed instance data.
 * @typedef {import('./wind.mjs').PlantField & {
 *   capacity: number,
 *   id: Uint32Array,
 *   rotation: Float32Array,
 *   sizeUnit: Float32Array,
 *   instances: Float32Array,
 *   windGain: number,
 *   wind: import('./wind.mjs').WindParams
 * }} GrassField
 *   `sizeUnit` is in [-1, 1]; `instances` holds GRASS_INSTANCE_FLOATS floats per slot; `windGain`
 *   in [0, 1] is the share of the parameters' wind speed and gusts that currently blows
 */

/** Per-plant Float32 arrays that move with their plant when slots compact. `x`, `y`, `scale` are rewritten per sync. */
const KEPT = /** @type {const} */ (['rotation', 'sizeUnit', 'freq', 'leanX', 'leanY', 'velX', 'velY', 'windX', 'windY']);
const ARRAYS = /** @type {const} */ ([...KEPT, 'x', 'y', 'scale']);

/**
 * @param {number} capacity
 * @returns {Pick<GrassField, 'id' | 'instances' | (typeof ARRAYS)[number]>}
 */
function allocate(capacity) {
  const floats = /** @type {Pick<GrassField, (typeof ARRAYS)[number]>} */ (
    Object.fromEntries(ARRAYS.map((key) => [key, new Float32Array(capacity)])));
  return { ...floats, id: new Uint32Array(capacity), instances: new Float32Array(capacity * GRASS_INSTANCE_FLOATS) };
}

/**
 * An empty field. A simulation reset restarts plant ids, so it needs a new one.
 * @param {number} [windGain] starting `windGain`; 1 keeps a blowing wind from fading in again after a reset
 * @returns {GrassField}
 */
export function createGrassField(windGain = 0) {
  return {
    ...allocate(INITIAL_CAPACITY),
    capacity: INITIAL_CAPACITY,
    count: 0,
    gustX: 0,
    gustY: 0,
    windGain,
    wind: { ...GRASS_WIND, speed_mps: 0, direction_deg: 0, gust_mps: 0 },
  };
}

/**
 * Makes `field` mirror the pool: survivors keep their rotation, size, sway frequency, lean and lean velocity, new
 * plants start at rest and dead ones are dropped. Both lists are in ascending id, so one forward merge pass matches
 * them in place (a survivor only moves to a lower slot). Mutates `field`.
 * @param {GrassField} field
 * @param {import('../../sim/state.mjs').PlantPool} plants
 * @param {number} count live plants in `plants`
 * @param {number} sizeJitter `size_jitter`, applied every call because it is live
 */
export function syncGrassField(field, plants, count, sizeJitter) {
  if (count > field.capacity) {
    let capacity = field.capacity;
    while (capacity < count) capacity *= 2;
    const next = allocate(capacity);
    for (const key of ARRAYS) next[key].set(field[key]);
    next.id.set(field.id);
    Object.assign(field, next, { capacity });
  }
  let old = 0;
  for (let i = 0; i < count; i++) {
    const id = plants.id[i];
    while (old < field.count && field.id[old] < id) old++;
    if (old < field.count && field.id[old] === id) {
      if (old !== i) for (const key of KEPT) field[key][i] = field[key][old];
      old++;
    } else {
      // Ids only grow, so a new plant follows every survivor and overwrites no slot still to be read.
      const random = mulberry32(plants.seed[i]);
      field.rotation[i] = random() * 2 * Math.PI;
      field.sizeUnit[i] = 2 * random() - 1;
      field.freq[i] = FREQ_MIN + FREQ_RANGE * random();
      field.leanX[i] = 0;
      field.leanY[i] = 0;
      field.velX[i] = 0;
      field.velY[i] = 0;
      field.windX[i] = 0;
      field.windY[i] = 0;
    }
    field.id[i] = id;
    field.x[i] = plants.x[i];
    field.y[i] = plants.y[i];
    field.scale[i] = 1 + sizeJitter * field.sizeUnit[i];
  }
  field.count = count;
}

/**
 * Steps every plant's lean spring by `dt`. Switching the wind fades the speed and gusts over WIND_FADE_S; once off
 * they are zero, so plants settle upright.
 * Mutates `field`.
 * @param {GrassField} field
 * @param {Pick<import('../../params.mjs').GladeParams, 'wind_speed_mps' | 'wind_direction_deg' | 'gust_mps'>} params
 * @param {boolean} on whether the wind blows
 * @param {number} dt s
 */
export function stepGrassWind(field, params, on, dt) {
  const target = on ? 1 : 0;
  const step = dt / WIND_FADE_S;
  const gain = field.windGain + Math.max(-step, Math.min(step, target - field.windGain));
  field.windGain = Math.abs(target - gain) < WIND_GAIN_EPSILON ? target : gain;
  field.wind.speed_mps = field.windGain * params.wind_speed_mps;
  field.wind.direction_deg = params.wind_direction_deg;
  field.wind.gust_mps = field.windGain * params.gust_mps;
  stepPlants(field, field.wind, dt);
}

/**
 * Writes one instance per plant into `field.instances` (layout: GRASS_INSTANCE_FLOATS in renderer.mjs). Growth
 * follows the peak (GG5) and vitality is energy over peak (GG6). `field` must have been synced with `plants`.
 * Mutates `field.instances`.
 * @param {GrassField} field
 * @param {import('../../sim/state.mjs').PlantPool} plants
 * @param {number} plantScale `plant_scale`, 1 is real size
 * @param {number[]} stageTimes the bake's stage times, the last one being full growth
 */
export function packGrassInstances(field, plants, plantScale, stageTimes) {
  const out = field.instances;
  const tEnd = stageTimes[stageTimes.length - 1];
  for (let i = 0, o = 0; i < field.count; i++, o += GRASS_INSTANCE_FLOATS) {
    const t = plants.peak[i] * tEnd;
    const pair = stagePair(stageTimes, t);
    out[o] = field.x[i];
    out[o + 1] = field.y[i];
    out[o + 2] = field.rotation[i];
    out[o + 3] = MM_PER_M * plantScale * field.scale[i];
    out[o + 4] = field.leanX[i];
    out[o + 5] = field.leanY[i];
    out[o + 6] = field.windX[i];
    out[o + 7] = field.windY[i];
    out[o + 8] = t;
    out[o + 9] = plants.energy[i] / plants.peak[i];
    out[o + 10] = pair.i0;
    out[o + 11] = pair.w;
  }
}

/**
 * Throws unless the bake was made with the simulation's point of no return.
 * @param {number} bakeVDead `decline.V_DEAD` of the bake
 * @param {number} simVDead `V_DEAD` of params.mjs
 */
export function assertBakeDeath(bakeVDead, simVDead) {
  if (bakeVDead !== simVDead) {
    throw new Error(`grass bake V_DEAD = ${bakeVDead} differs from V_DEAD = ${simVDead} in params.mjs; re-bake the ` +
      'grass or set params.mjs to the value of the bake');
  }
}
