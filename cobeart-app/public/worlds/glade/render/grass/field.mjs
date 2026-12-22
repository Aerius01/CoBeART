// Per-plant wind state and instance values of the live grass (BRIEF.md "Rendering"). Pure module: no DOM or WebGL,
// so node --test can import it. The functions that take a field mutate only that field.
import { GRASS_INSTANCE_FLOATS, writeGrowth, writePlacement } from './instance.mjs';
import { GRASS_WIND, mulberry32, stepPlants } from './wind.mjs';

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

/**
 * Per-plant Float32 arrays that move with their plant when slots compact. The rest are rewritten before packing:
 * `x`, `y`, `scale` per sync and `windX`, `windY` per wind step.
 */
const KEPT = /** @type {const} */ (['rotation', 'sizeUnit', 'freq', 'leanX', 'leanY', 'velX', 'velY']);
const ARRAYS = /** @type {const} */ ([...KEPT, 'windX', 'windY', 'x', 'y', 'scale']);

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
 * An empty field with the wind not yet blowing.
 * @returns {GrassField}
 */
export function createGrassField() {
  return {
    ...allocate(INITIAL_CAPACITY),
    capacity: INITIAL_CAPACITY,
    count: 0,
    gustX: 0,
    gustY: 0,
    windGain: 0,
    wind: { ...GRASS_WIND, speed_mps: 0, direction_deg: 0, gust_mps: 0 },
  };
}

/**
 * Drops every plant, as a simulation reset restarts plant ids. The wind blows on: its gain and gust offset are kept.
 * Mutates `field`.
 * @param {GrassField} field
 */
export function clearGrassField(field) {
  field.count = 0;
}

/**
 * The KEPT arrays of `field`, looked up once per sync because field[key] with a changing key is slow inside the plant
 * loop. A function of its own: a closure over `field` inside syncGrassField would slow that loop too.
 * @param {GrassField} field
 * @returns {Float32Array[]}
 */
const keptArrays = (field) => KEPT.map((key) => field[key]);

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
  const kept = keptArrays(field);
  let old = 0;
  for (let i = 0; i < count; i++) {
    const id = plants.id[i];
    while (old < field.count && field.id[old] < id) old++;
    if (old < field.count && field.id[old] === id) {
      if (old !== i) for (const array of kept) array[i] = array[old];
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
 * Writes one instance per plant into `field.instances` (layout: GRASS_INSTANCE_FLOATS in instance.mjs). Growth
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
    writePlacement(out, o, field, i, MM_PER_M * plantScale);
    writeGrowth(out, o, stageTimes, plants.peak[i] * tEnd, plants.energy[i] / plants.peak[i]);
  }
}
