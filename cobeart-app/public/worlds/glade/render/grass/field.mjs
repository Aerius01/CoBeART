// Per-plant wind state, plant table and leaf records of the live grass (BRIEF.md "Rendering"). Pure module: no DOM or
// WebGL, so node --test can import it. The functions that take a field mutate only that field.
import { leafCount } from '../../engine/plant.mjs';
import { poseLeaves } from '../../engine/pose.mjs';
import { LEAF_FLOATS, PLANT_FLOATS, createPlantTable } from '../organ/leaf-layout.mjs';
import { writePlacement } from './instance.mjs';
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
const INITIAL_LEAF_CAPACITY = 4096;
/** The depth range is rounded up to this step in mm, so that the view matrix changes rarely. */
const HEIGHT_STEP_MM = 100;
const FREQ_MIN = 0.85;
const FREQ_RANGE = 0.3;
const MM_PER_M = 1000;

/**
 * The live plants in the pool's order (ascending id), as stepPlants' PlantField plus what stays constant for a
 * plant's life, and what the leaf renderer draws.
 * @typedef {import('./wind.mjs').PlantField & {
 *   capacity: number,
 *   id: Uint32Array,
 *   rotation: Float32Array,
 *   sizeUnit: Float32Array,
 *   maxTextureSize: number,
 *   table: import('../organ/leaf-layout.mjs').PlantTable,
 *   records: Float32Array,
 *   leafCount: number,
 *   heightMm: number,
 *   windGain: number,
 *   wind: import('./wind.mjs').WindParams
 * }} GrassField
 *   `sizeUnit` is in [-1, 1]; `table` has `capacity` rows, of which the first `count` are written; `records` holds
 *   `leafCount` leaf records; `heightMm` bounds how far from the floor any of them reaches; `windGain` in [0, 1] is
 *   the share of the parameters' wind speed and gusts that currently blows
 */

/**
 * Per-plant Float32 arrays that move with their plant when slots compact. The rest are rewritten before packing:
 * `x`, `y`, `scale` per sync and `windX`, `windY` per wind step.
 */
const KEPT = /** @type {const} */ (['rotation', 'sizeUnit', 'freq', 'leanX', 'leanY', 'velX', 'velY']);
const ARRAYS = /** @type {const} */ ([...KEPT, 'windX', 'windY', 'x', 'y', 'scale']);

/**
 * @param {number} capacity
 * @param {number} maxTextureSize
 * @returns {Pick<GrassField, 'id' | 'table' | (typeof ARRAYS)[number]>}
 */
function allocate(capacity, maxTextureSize) {
  const floats = /** @type {Pick<GrassField, (typeof ARRAYS)[number]>} */ (
    Object.fromEntries(ARRAYS.map((key) => [key, new Float32Array(capacity)])));
  return { ...floats, id: new Uint32Array(capacity), table: createPlantTable(capacity, maxTextureSize) };
}

/**
 * An empty field with the wind not yet blowing.
 * @param {number} maxTextureSize MAX_TEXTURE_SIZE of the context that draws it
 * @returns {GrassField}
 */
export function createGrassField(maxTextureSize) {
  return {
    ...allocate(INITIAL_CAPACITY, maxTextureSize),
    capacity: INITIAL_CAPACITY,
    maxTextureSize,
    records: new Float32Array(INITIAL_LEAF_CAPACITY * LEAF_FLOATS),
    leafCount: 0,
    heightMm: HEIGHT_STEP_MM,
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
  field.leafCount = 0;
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
    const next = allocate(capacity, field.maxTextureSize);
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
 * Writes the plant table and the leaf records, plant i of the field being plant index i. The leaves are posed between
 * each plant's last two engine steps, so `field` must have been synced with `plants`. Also bounds the leaves' height,
 * which has no limit of its own (GE40). Grows the record array by doubling. Mutates `field`.
 * @param {GrassField} field
 * @param {import('../../sim/state.mjs').PlantPool} plants
 * @param {import('../../engine/species.mjs').Species} species
 * @param {number} interval s between two engine steps of a plant
 * @param {number} plantScale `plant_scale`, 1 is real size
 */
export function packLeaves(field, plants, species, interval, plantScale) {
  const { plant, owed } = plants;
  const { count, table } = field;
  let needed = 0;
  for (let i = 0; i < count; i++) needed += leafCount(plant[i]);
  if (needed * LEAF_FLOATS > field.records.length) {
    let length = field.records.length;
    while (length < needed * LEAF_FLOATS) length *= 2;
    field.records = new Float32Array(length);
  }
  const { records } = field;
  const { sheath_m: sheath, blade_m: blade } = species.organs.leaf.reference;
  let next = 0;
  let height = 0;
  for (let i = 0; i < count; i++) {
    const mmPerModelMetre = MM_PER_M * plantScale * field.scale[i];
    writePlacement(table.data, i * PLANT_FLOATS, field, i, MM_PER_M * plantScale);
    const end = poseLeaves(plant[i], species, Math.min(1, owed[i] / interval), i, records, next);
    let top = 0;
    for (let o = next * LEAF_FLOATS; o < end * LEAF_FLOATS; o += LEAF_FLOATS) {
      // Base height, then sheath (at most its offset plus the reference's), enclosed length and blade.
      top = Math.max(top, records[o + 2] + records[o + 15] + records[o + 3] * (sheath + blade) + records[o + 10]);
    }
    height = Math.max(height, top * mmPerModelMetre);
    next = end;
  }
  field.leafCount = next;
  field.heightMm = Math.max(1, Math.ceil(height / HEIGHT_STEP_MM)) * HEIGHT_STEP_MM;
}
