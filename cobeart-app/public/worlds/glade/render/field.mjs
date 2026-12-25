// Per-plant wind state, plant table and leaf records of the live grass (BRIEF.md "Rendering"). Pure module: no DOM or
// WebGL, so node --test can import it. The functions that take a field mutate only that field.
import { leafCount } from '../engine/plant.mjs';
import { poseLeaves, writePoseClock } from '../engine/pose.mjs';
import { engineInterval } from '../sim/plants.mjs';
import {
  LEAF_FLOATS, PLANT_CLOCK, PLANT_FLOATS, createPlantTable, leafTop, writePlacement,
} from './organ/leaf-layout.mjs';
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
const INITIAL_GROUP_CAPACITY = 512;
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
 *   maxTextureSize: number,
 *   row: Uint32Array,
 *   top: Float32Array,
 *   lastClock: Float32Array,
 *   lastDt: Float32Array,
 *   freeRows: number[],
 *   rowCount: number,
 *   table: import('./organ/leaf-layout.mjs').PlantTable,
 *   groups: import('./organ/leaf-layout.mjs').LeafGroup[],
 *   version: number,
 *   packedTick: number,
 *   packedSpecies: import('../engine/species.mjs').Species | null,
 *   leafCount: number,
 *   heightMm: number,
 *   windGain: number,
 *   wind: import('./wind.mjs').WindParams
 * }} GrassField
 *   `row` is the plant's row in `table`, the same for its whole life, as its leaf records point to it: pool slots shift
 *   when older plants go. `table` has `capacity` rows; the first `rowCount` have been used, `freeRows` are those of
 *   them without a plant. Group g holds the leaves of the plants with `id % groups.length === g`, which take their
 *   engine steps together, as they were packed at tick `packedTick` with `packedSpecies` (null before the first time);
 *   `version` is the highest a group has had. `top` is how far above its base a plant's leaves reach, in model metres,
 *   `lastClock` (P) and `lastDt` (s) how long the step was that its records hold; 0 without records.
 *   `leafCount` counts the records of all groups, leaves about to be born included; `heightMm` bounds how far
 *   from the floor any of them reaches; `windGain` in [0, 1] is the share of the parameters' wind speed and gusts that
 *   currently blows
 */

/**
 * Per-plant arrays that move with their plant when slots compact. The rest are rewritten before packing: `x`, `y`,
 * `rotation`, `scale` per sync and `windX`, `windY` per wind step.
 */
const KEPT = /** @type {const} */ (['freq', 'leanX', 'leanY', 'velX', 'velY', 'top', 'lastClock', 'lastDt', 'row']);
const FLOATS = /** @type {const} */ ([
  'freq', 'leanX', 'leanY', 'velX', 'velY', 'top', 'lastClock', 'lastDt', 'windX', 'windY', 'x', 'y', 'rotation',
  'scale',
]);

/**
 * @param {number} capacity
 * @param {number} maxTextureSize
 * @returns {Pick<GrassField, 'id' | 'row' | 'table' | (typeof FLOATS)[number]>}
 */
function allocate(capacity, maxTextureSize) {
  const floats = /** @type {Pick<GrassField, (typeof FLOATS)[number]>} */ (
    Object.fromEntries(FLOATS.map((key) => [key, new Float32Array(capacity)])));
  return {
    ...floats, id: new Uint32Array(capacity), row: new Uint32Array(capacity),
    table: createPlantTable(capacity, maxTextureSize),
  };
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
    freeRows: [],
    rowCount: 0,
    groups: [],
    version: 0,
    packedTick: 0,
    packedSpecies: null,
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
  field.freeRows.length = 0;
  field.rowCount = 0;
  field.packedSpecies = null;
}

/**
 * The KEPT arrays of `field`, looked up once per sync because field[key] with a changing key is slow inside the plant
 * loop. A function of its own: a closure over `field` inside syncGrassField would slow that loop too.
 * @param {GrassField} field
 * @returns {(Float32Array | Uint32Array)[]}
 */
const keptArrays = (field) => KEPT.map((key) => field[key]);

/**
 * Makes `field` mirror the pool: survivors keep their table row, sway frequency, lean and lean velocity, new plants
 * start at rest in a free row and dead ones are dropped. Both lists are in ascending id, so one forward merge pass
 * matches them in place (a survivor only moves to a lower slot). Mutates `field`.
 * @param {GrassField} field
 * @param {import('../sim/state.mjs').PlantPool} plants
 * @param {number} count live plants in `plants`
 * @param {number} sizeJitter `size_jitter`, applied every call because it is live
 */
export function syncGrassField(field, plants, count, sizeJitter) {
  if (count > field.capacity) {
    let capacity = field.capacity;
    while (capacity < count) capacity *= 2;
    const next = allocate(capacity, field.maxTextureSize);
    for (const key of FLOATS) next[key].set(field[key]);
    next.id.set(field.id);
    next.row.set(field.row);
    Object.assign(field, next, { capacity });
  }
  const kept = keptArrays(field);
  let old = 0;
  for (let i = 0; i < count; i++) {
    const id = plants.id[i];
    while (old < field.count && field.id[old] < id) field.freeRows.push(field.row[old++]);
    if (old < field.count && field.id[old] === id) {
      if (old !== i) for (const array of kept) array[i] = array[old];
      old++;
    } else {
      // Ids only grow, so a new plant follows every survivor and overwrites no slot still to be read.
      field.row[i] = field.freeRows.pop() ?? field.rowCount++;
      field.top[i] = 0;
      field.lastClock[i] = 0;
      field.lastDt[i] = 0;
      field.freq[i] = FREQ_MIN + FREQ_RANGE * mulberry32(plants.seed[i])();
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
    field.rotation[i] = plants.rotation[i];
    field.scale[i] = 1 + sizeJitter * plants.sizeUnit[i];
  }
  while (old < field.count) field.freeRows.push(field.row[old++]);
  field.count = count;
}

/**
 * Steps every plant's lean spring by `dt`. Switching the wind fades the speed and gusts over WIND_FADE_S; once off
 * they are zero, so plants settle upright.
 * Mutates `field`.
 * @param {GrassField} field
 * @param {Pick<import('../params.mjs').GladeParams, 'wind_speed_mps' | 'wind_direction_deg' | 'gust_mps'>} params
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
 * Empties the groups whose turn to step came since the last packing and gives them another version; all of them if the
 * records no longer fit the state: after clearGrassField, with a new species or another number of groups.
 * @param {GrassField} field
 * @param {number} tick
 * @param {import('../engine/species.mjs').Species} species
 * @param {number} interval simulation steps between two engine steps of a plant
 * @returns {number} the version of the emptied groups, which no other group has
 */
function openGroups(field, tick, species, interval) {
  const all = field.packedSpecies !== species || field.groups.length !== interval;
  if (field.groups.length !== interval) {
    field.groups = Array.from({ length: interval }, () =>
      ({ records: new Float32Array(INITIAL_GROUP_CAPACITY * LEAF_FLOATS), leafCount: 0, version: 0 }));
  }
  const steps = all ? interval : Math.min(interval, tick - field.packedTick);
  field.version++;
  for (let k = 0; k < steps; k++) {
    // A plant steps at the ticks where id + tick is a multiple of the interval (isDue of sim/plants.mjs).
    const group = field.groups[(interval - ((tick - k) % interval)) % interval];
    group.leafCount = 0;
    group.version = field.version;
  }
  field.packedTick = tick;
  field.packedSpecies = species;
  return field.version;
}

/** Makes room in `group` for `count` more records, by doubling. */
function reserveRecords(group, count) {
  const needed = (group.leafCount + count) * LEAF_FLOATS;
  if (needed <= group.records.length) return;
  let { length } = group.records;
  while (length < needed) length *= 2;
  const records = new Float32Array(length);
  records.set(group.records);
  group.records = records;
}

/** How far above its base the records `first` to `end` reach, in model metres. */
function highestTop(records, first, end, reference) {
  let top = 0;
  for (let o = first * LEAF_FLOATS; o < end * LEAF_FLOATS; o += LEAF_FLOATS) {
    top = Math.max(top, leafTop(records, o, reference));
  }
  return top;
}

/**
 * Writes the leaf records of the plants that may have stepped since the last call (GM36). In between, the shader moves
 * the leaves from one engine step to the next by the plants' clocks, which packLeaves writes. A plant that is gone went
 * in its own step, so its group is written anew. A plant without a step has no size yet and no records. `field` must
 * have been synced with the state. Mutates `field`.
 * @param {GrassField} field
 * @param {Pick<import('../sim/state.mjs').GladeState, 'plants' | 'tick'>} state
 * @param {import('../engine/species.mjs').Species} species
 * @param {number} dt s, a simulation step
 */
export function packDueLeaves(field, { plants: { plant }, tick }, species, dt) {
  const interval = engineInterval(dt);
  const open = openGroups(field, tick, species, interval);
  const { count, id, row, top, lastClock, lastDt, groups } = field;
  if (groups.every((group) => group.version !== open)) return;
  for (let i = 0; i < count; i++) {
    const group = groups[id[i] % interval];
    if (group.version !== open || plant[i].lastDt === 0) continue;
    reserveRecords(group, leafCount(plant[i]));
    const end = poseLeaves(plant[i], species, row[i], group.records, group.leafCount);
    top[i] = highestTop(group.records, group.leafCount, end, species.organs.leaf.reference);
    group.leafCount = end;
    lastClock[i] = plant[i].lastClock;
    lastDt[i] = plant[i].lastDt;
  }
  field.leafCount = groups.reduce((sum, group) => sum + group.leafCount, 0);
}

/**
 * Brings the leaves to the present moment: writes where each plant stands, how the wind moves it and how far it is
 * between its last two engine steps into its row of the plant table. Also bounds the height of the packed leaves, which
 * has no limit of its own (GE40). `field` must have been synced with `plants`. Mutates `field`.
 * @param {GrassField} field
 * @param {import('../sim/state.mjs').PlantPool} plants
 * @param {import('../engine/species.mjs').Species} species
 * @param {number} interval s between two engine steps of a plant
 * @param {number} plantScale `plant_scale`, 1 is real size
 */
export function packLeaves(field, { owed }, species, interval, plantScale) {
  const { count, table: { data }, row, top, scale, lastClock, lastDt } = field;
  const { fade_s: fadeSeconds } = species.organs.leaf;
  const mmPerModelMetre = MM_PER_M * plantScale;
  let height = 0;
  for (let i = 0; i < count; i++) {
    const o = row[i] * PLANT_FLOATS;
    writePlacement(data, o, field, i, mmPerModelMetre);
    writePoseClock(lastClock[i], lastDt[i] / fadeSeconds, Math.min(1, owed[i] / interval), data, o + PLANT_CLOCK);
    height = Math.max(height, top[i] * mmPerModelMetre * scale[i]);
  }
  field.heightMm = Math.max(1, Math.ceil(height / HEIGHT_STEP_MM)) * HEIGHT_STEP_MM;
}
