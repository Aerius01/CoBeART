// Per-plant wind state, plant table and the records of leaves, stem pieces and flowers of the live plants (BRIEF.md
// "Rendering"). Pure module: no DOM or WebGL, so node --test can import it. The functions that take a field mutate only
// that field.
import { leafCount } from '../engine/plant.mjs';
import { poseLeaves, writePoseClock } from '../engine/pose.mjs';
import { poseStepParts } from '../engine/pose-parts.mjs';
import { dueGroup, engineInterval } from '../sim/plants.mjs';
import {
  LEAF_FLOATS, PLANT_CLOCK, PLANT_FLOATS, createPlantTable, leafTop, writePlacement,
} from './organ/leaf-layout.mjs';
import {
  FLOWER_RECORD_FLOATS, LIFT_FLOATS, PLANT_TINT, STEM_RECORD_FLOATS, plantTint,
} from './organ/part-layout.mjs';
import { GRASS_WIND, moveGusts, mulberry32, settlePlants, stepPlants } from './wind.mjs';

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
 * What the records show of each plant, by its row in the plant table, so that it stays put when pool slots shift.
 * All but `shownClock` and `top` mean nothing while it has no records, and those of stem pieces and flowers for a
 * species without such parts.
 * @typedef {object} ShownPlants
 * @property {Uint32Array} first its first leaf record in its group
 * @property {Uint32Array} count its leaf records
 * @property {Uint32Array} firstStem
 * @property {Uint32Array} stemCount
 * @property {Uint32Array} firstFlower
 * @property {Uint32Array} flowerCount
 * @property {Float64Array} grownAt P on the plant's clock, from which on neither its growth nor its lean changes with
 *   its age. This and the next two are kept only for a species with stem pieces or flowers
 * @property {Uint8Array} calm 1 if nothing it had lost health or was fading when it was packed last
 * @property {Float64Array} time s, the plant's age when it was packed last; NaN before the first time
 * @property {Float64Array} shownClock the plant's `shownClock` when they were posed, by which they are known to be
 *   still right; NaN without records
 * @property {Float32Array} top how far above its base its leaves, stem pieces and flowers reach, in model metres;
 *   0 without records
 * @property {Float64Array} sinceShown P from `shownClock` to the plant's last step
 * @property {Float32Array} lastClock P, how long that step was
 * @property {Float32Array} lastDt the same in s
 */

/**
 * The live plants in the pool's order (ascending id), as stepPlants' PlantField plus what stays constant for a
 * plant's life, and what the renderers of leaves, stem pieces and flowers draw.
 * @typedef {import('./wind.mjs').PlantField & {
 *   capacity: number,
 *   id: Uint32Array,
 *   rotation: Float32Array,
 *   maxTextureSize: number,
 *   row: Uint32Array,
 *   shown: ShownPlants,
 *   freeRows: number[],
 *   table: import('./organ/leaf-layout.mjs').PlantTable,
 *   groups: import('./organ/part-layout.mjs').PartGroup[],
 *   spare: Record<RecordKey, Float32Array>,
 *   version: number,
 *   packedTick: number,
 *   packedSpecies: import('../engine/species.mjs').Species | null,
 *   leafCount: number,
 *   stemCount: number,
 *   flowerCount: number,
 *   heightMm: number,
 *   sizeJitter: number,
 *   windGain: number,
 *   settled: boolean,
 *   wind: import('./wind.mjs').WindParams
 * }} GrassField
 *   `row` is the plant's row in `table`, the same for its whole life, as its leaf records point to it: pool slots shift
 *   when older plants go. `table` has `capacity` rows; of its `used` ones, `freeRows` are those without a plant. Its
 *   rows keep the tint they got at the plant's birth. Group g holds the leaves, stem pieces and flowers of the plants
 *   with `id % groups.length === g`, which take their engine steps together, as they were packed at tick `packedTick`
 *   with `packedSpecies` (null before the first time); `version` is the highest a group has had. The next group is
 *   written into `spare`, whose place its old records then take. `leafCount`, `stemCount` and `flowerCount` count the
 *   records of all groups, those about to be born included; `heightMm` bounds how far from the floor any of them
 *   reaches; `windGain` in [0, 1] is the share of the parameters' wind speed and gusts that currently blows.
 *   `sizeJitter` is that of the last sync, NaN before the first. `settled` says that no wind blows and every plant is
 *   upright and still; new plants are born so
 */

const FLOATS = /** @type {const} */ ([
  'freq', 'leanX', 'leanY', 'velX', 'velY', 'windX', 'windY', 'x', 'y', 'rotation', 'scale',
]);

/**
 * @param {number} capacity table rows
 * @returns {ShownPlants}
 */
const createShown = (capacity) => ({
  first: new Uint32Array(capacity), count: new Uint32Array(capacity), shownClock: new Float64Array(capacity).fill(NaN),
  firstStem: new Uint32Array(capacity), stemCount: new Uint32Array(capacity),
  firstFlower: new Uint32Array(capacity), flowerCount: new Uint32Array(capacity),
  grownAt: new Float64Array(capacity), calm: new Uint8Array(capacity), time: new Float64Array(capacity),
  top: new Float32Array(capacity),
  sinceShown: new Float64Array(capacity), lastClock: new Float32Array(capacity), lastDt: new Float32Array(capacity),
});

/**
 * @param {number} capacity
 * @param {number} maxTextureSize
 * @returns {Pick<GrassField, 'id' | 'row' | 'shown' | 'table' | (typeof FLOATS)[number]>}
 */
function allocate(capacity, maxTextureSize) {
  const floats = /** @type {Pick<GrassField, (typeof FLOATS)[number]>} */ (
    Object.fromEntries(FLOATS.map((key) => [key, new Float32Array(capacity)])));
  return {
    ...floats, id: new Uint32Array(capacity), row: new Uint32Array(capacity),
    shown: createShown(capacity),
    table: { ...createPlantTable(capacity, maxTextureSize), used: 0 },
  };
}

/** The arrays of a group with their floats per record, where it counts them and the slots that hold births. */
const RECORD_KINDS = /** @type {const} */ ({
  records: { floats: LEAF_FLOATS, count: 'leafCount', births: [6, 17, 21, 25] },
  lifts: { floats: LIFT_FLOATS, count: 'liftCount', births: [3] },
  stems: { floats: STEM_RECORD_FLOATS, count: 'stemCount', births: [3, 7] },
  flowers: { floats: FLOWER_RECORD_FLOATS, count: 'flowerCount', births: [3, 7] },
});
/** @typedef {keyof typeof RECORD_KINDS} RecordKey */
/** Those only a species with stem pieces or flowers has. */
const PART_KEYS = /** @type {const} */ (['lifts', 'stems', 'flowers']);

/** The arrays of a group that has no records yet. Those of parts get room with the first one. */
const createRecords = () => ({
  records: new Float32Array(INITIAL_GROUP_CAPACITY * LEAF_FLOATS), lifts: new Float32Array(0),
  stems: new Float32Array(0), flowers: new Float32Array(0),
});

/** @returns {import('./organ/part-layout.mjs').PartGroup} an empty one */
export const createGroup = () => ({
  ...createRecords(), leafCount: 0, liftCount: 0, stemCount: 0, flowerCount: 0, version: 0,
});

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
    groups: [],
    spare: createRecords(),
    version: 0,
    packedTick: 0,
    packedSpecies: null,
    leafCount: 0,
    stemCount: 0,
    flowerCount: 0,
    heightMm: HEIGHT_STEP_MM,
    count: 0,
    gustX: 0,
    gustY: 0,
    sizeJitter: NaN,
    windGain: 0,
    settled: false,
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
  field.stemCount = 0;
  field.flowerCount = 0;
  field.freeRows.length = 0;
  field.table.used = 0;
  field.packedSpecies = null;
}

/**
 * Whether a sync with these plants would change nothing: ids only grow, so with as many plants and the same youngest
 * one none came or went.
 */
const isSynced = (field, { id }, count, sizeJitter) =>
  count === field.count && sizeJitter === field.sizeJitter && (count === 0 || id[count - 1] === field.id[count - 1]);

/**
 * Moves what a plant keeps for life from slot `from` down to `to`. The rest is rewritten before packing: `x`, `y`,
 * `rotation`, `scale` by a sync and `windX`, `windY` by a wind step.
 */
function moveSlot(field, to, from) {
  field.row[to] = field.row[from];
  field.freq[to] = field.freq[from];
  field.leanX[to] = field.leanX[from];
  field.leanY[to] = field.leanY[from];
  field.velX[to] = field.velX[from];
  field.velY[to] = field.velY[from];
}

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
  if (isSynced(field, plants, count, sizeJitter)) return;
  field.sizeJitter = sizeJitter;
  if (count > field.capacity) {
    let capacity = field.capacity;
    while (capacity < count) capacity *= 2;
    const next = allocate(capacity, field.maxTextureSize);
    for (const key of FLOATS) next[key].set(field[key]);
    next.id.set(field.id);
    next.row.set(field.row);
    for (const key of Object.keys(next.shown)) next.shown[key].set(field.shown[key]);
    // For the tints; the other floats are written every frame.
    next.table.data.set(field.table.data.subarray(0, field.table.used * PLANT_FLOATS));
    next.table.used = field.table.used;
    Object.assign(field, next, { capacity });
  }
  let old = 0;
  for (let i = 0; i < count; i++) {
    const id = plants.id[i];
    while (old < field.count && field.id[old] < id) field.freeRows.push(field.row[old++]);
    if (old < field.count && field.id[old] === id) {
      if (old !== i) moveSlot(field, i, old);
      old++;
    } else {
      // Ids only grow, so a new plant follows every survivor and overwrites no slot still to be read.
      field.row[i] = field.freeRows.pop() ?? field.table.used++;
      field.shown.shownClock[field.row[i]] = NaN;
      field.shown.time[field.row[i]] = NaN;
      field.shown.top[field.row[i]] = 0;
      field.table.data[field.row[i] * PLANT_FLOATS + PLANT_TINT] = plantTint(plants.seed[i]);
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
 * they are zero, so plants settle upright, and from then on only the gust pattern moves on.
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
  if (field.settled && field.windGain === 0) {
    moveGusts(field, field.wind, dt);
    return;
  }
  stepPlants(field, field.wind, dt);
  field.settled = field.windGain === 0 && settlePlants(field);
}

/**
 * Which groups may have stepped since the last packing; all of them if none of the records fits the state any more.
 * @param {GrassField} field
 * @param {number} tick
 * @param {boolean} stale
 * @returns {number[]}
 */
function dueGroups({ groups: { length: interval }, packedTick }, tick, stale) {
  const steps = stale ? interval : Math.min(interval, tick - packedTick);
  return Array.from({ length: steps }, (_, k) => dueGroup(tick - k, interval));
}

/**
 * Makes room in `group` for `count` more records of the kind `key`, by doubling.
 * @param {import('./organ/part-layout.mjs').PartGroup} group changed in place
 * @param {RecordKey} key
 * @param {number} count
 */
export function reserveRecords(group, key, count) {
  const { floats, count: counted } = RECORD_KINDS[key];
  const needed = (group[counted] + count) * floats;
  if (needed <= group[key].length) return;
  let length = group[key].length || INITIAL_GROUP_CAPACITY * floats;
  while (length < needed) length *= 2;
  const records = new Float32Array(length);
  records.set(group[key]);
  group[key] = records;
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
 * Appends the parts of the plant in table row `row` to its group, posed anew, and how its leaves move.
 * @returns {number} how far above its base they reach, model metres
 */
function appendPosedParts(shown, group, row, plant, species) {
  const lifts = species.organs.stem === undefined ? 0 : leafCount(plant);
  reserveRecords(group, 'lifts', lifts);
  reserveRecords(group, 'stems', plant.pieces.length);
  reserveRecords(group, 'flowers', plant.flowers.length);
  const top = poseStepParts(plant, species, row, group);
  shown.firstStem[row] = group.stemCount;
  shown.stemCount[row] = plant.pieces.length;
  shown.firstFlower[row] = group.flowerCount;
  shown.flowerCount[row] = plant.flowers.length;
  shown.grownAt[row] = lastGrownAt(plant, species);
  group.liftCount += lifts;
  group.stemCount += plant.pieces.length;
  group.flowerCount += plant.flowers.length;
  return top;
}

/**
 * Appends the leaf records of the plant in table row `row` to its group, posed anew.
 * @param {ShownPlants} shown changed in place
 * @param {import('./organ/part-layout.mjs').PartGroup} group changed in place
 * @param {number} row
 * @param {import('../engine/plant.mjs').Plant} plant
 * @param {import('../engine/species.mjs').Species} species
 * @param {number} partTop how far above its base its stem pieces and flowers reach, model metres
 */
function appendPosedLeaves(shown, group, row, plant, species, partTop) {
  const first = group.leafCount;
  reserveRecords(group, 'records', leafCount(plant));
  const end = poseLeaves(plant, species, row, group.records, first);
  shown.first[row] = first;
  shown.count[row] = end - first;
  shown.shownClock[row] = plant.shownClock;
  shown.top[row] = Math.max(partTop, highestTop(group.records, first, end, species.organs.leaf.reference));
  group.leafCount = end;
}

/**
 * Appends `count` records of the kind `key` to `group` as they stand in `old` from `first` on.
 * @returns {number} the first one's place in the group
 */
function appendCopy(group, key, old, first, count) {
  const { floats, count: counted } = RECORD_KINDS[key];
  const at = group[counted];
  if (count === 0) return at;
  reserveRecords(group, key, count);
  group[key].set(old[key].subarray(first * floats, (first + count) * floats), at * floats);
  group[counted] = at + count;
  return at;
}

/**
 * When on the plant's clock the last of its leaves and stem pieces is full grown. A flower has its full weight in the
 * lean of its shoot at the age at which a leaf has its own.
 */
function lastGrownAt({ leaves, flowers, pieces }, { organs: { leaf, stem } }) {
  let last = -Infinity;
  for (const { birth } of leaves) last = Math.max(last, birth + leaf.reference.elongation_age);
  for (const { birth } of flowers) last = Math.max(last, birth + leaf.reference.elongation_age);
  for (const { birth } of pieces) last = Math.max(last, birth + stem.elongation_age);
  return last;
}

/** Seconds by which two sums of time steps may differ. */
const TIME_TOLERANCE = 1e-6;

/**
 * Whether the plant in table row `row`, of a species with stem pieces or flowers, went through its last full step
 * unchanged but for its age, so that its former records hold but for the births: the step before was packed, no organ
 * came or went, no leaf or stem piece lengthened, and nothing lost health or faded in either step. An organ goes only
 * after it has faded, so without that equal counts mean the same organs. Reads none of these, which are many and lie
 * apart in memory. Of the full steps in a full standing meadow half are such, as grown plants decide on roots and
 * seeds.
 */
const onlyAged = (shown, row, plant) =>
  shown.calm[row] === 1 && !plant.restless &&
  shown.count[row] === plant.leaves.length && shown.stemCount[row] === plant.pieces.length &&
  shown.flowerCount[row] === plant.flowers.length && shown.grownAt[row] <= plant.clock - plant.lastClock &&
  Math.abs(plant.time - plant.lastDt - shown.time[row]) < TIME_TOLERANCE;

/** Moves the births in `count` records of the kind `key` from `first` on by `ago` P into the past. */
function ageRecords(group, key, first, count, ago) {
  const { floats, births } = RECORD_KINDS[key];
  const records = group[key];
  for (let o = first * floats; o < (first + count) * floats; o += floats) {
    for (let k = 0; k < births.length; k++) records[o + births[k]] -= ago;
  }
}

/**
 * Appends the records of a plant that is onlyAged as they stand in `old`, with their births counted from its new
 * `shownClock`. Rounding them each time shifts an age by less than a thousandth of a phyllochron up to an age of 120.
 */
function appendAged(shown, group, row, old, plant, species) {
  const ago = plant.shownClock - shown.shownClock[row];
  appendKept(shown, group, row, old, species, true);
  shown.shownClock[row] = plant.shownClock;
  const count = shown.count[row];
  ageRecords(group, 'records', shown.first[row], count, ago);
  if (species.organs.stem !== undefined) ageRecords(group, 'lifts', shown.first[row], count, ago);
  ageRecords(group, 'stems', shown.firstStem[row], shown.stemCount[row], ago);
  ageRecords(group, 'flowers', shown.firstFlower[row], shown.flowerCount[row], ago);
}

/** Appends the records of the plant in table row `row` to its group as they stand in `old`, its former ones. */
function appendKept(shown, group, row, old, species, withParts) {
  const first = shown.first[row];
  shown.first[row] = appendCopy(group, 'records', old, first, shown.count[row]);
  if (!withParts) return;
  if (species.organs.stem !== undefined) appendCopy(group, 'lifts', old, first, shown.count[row]);
  shown.firstStem[row] = appendCopy(group, 'stems', old, shown.firstStem[row], shown.stemCount[row]);
  shown.firstFlower[row] = appendCopy(group, 'flowers', old, shown.firstFlower[row], shown.flowerCount[row]);
}

/** Exchanges the arrays of `group` under `keys` with the spare ones, in place. */
function swapRecords(group, spare, keys) {
  for (const key of keys) {
    const old = group[key];
    group[key] = spare[key];
    spare[key] = old;
  }
}

/**
 * Writes group `g` into the spare arrays, which take the place of its own. Plants that only rested since their records
 * were posed keep them, unless all are `stale`; so do, with older births, those of a species with parts that
 * onlyAged.
 * @param {GrassField} field
 * @param {number} g
 * @param {readonly import('../engine/plant.mjs').Plant[]} plants by slot
 * @param {import('../engine/species.mjs').Species} species
 * @param {boolean} stale
 */
function packGroup(field, g, plants, species, stale) {
  const { count, id, row, shown, groups, spare } = field;
  const group = groups[g];
  const { stem, flower } = species.organs;
  const withParts = stem !== undefined || flower !== undefined;
  // From here on `spare` holds the former records.
  swapRecords(group, spare, ['records']);
  if (withParts) swapRecords(group, spare, PART_KEYS);
  group.leafCount = 0;
  group.liftCount = 0;
  group.stemCount = 0;
  group.flowerCount = 0;
  group.version = field.version;
  for (let i = 0; i < count; i++) {
    if (id[i] % groups.length !== g) continue;
    const plant = plants[i];
    if (plant.lastDt === 0) continue;
    const r = row[i];
    if (!stale && shown.shownClock[r] === plant.shownClock) {
      appendKept(shown, group, r, spare, species, withParts);
    } else if (withParts && !stale && onlyAged(shown, r, plant)) {
      appendAged(shown, group, r, spare, plant, species);
    } else {
      const partTop = withParts ? appendPosedParts(shown, group, r, plant, species) : 0;
      appendPosedLeaves(shown, group, r, plant, species, partTop);
    }
    if (withParts) {
      shown.calm[r] = plant.restless ? 0 : 1;
      shown.time[r] = plant.time;
    }
    shown.sinceShown[r] = plant.clock - plant.shownClock;
    shown.lastClock[r] = plant.lastClock;
    shown.lastDt[r] = plant.lastDt;
  }
}

/** The records of a kind in all groups, by where a group counts them. */
const totalOf = ({ groups }, counted) => groups.reduce((sum, group) => sum + group[counted], 0);

/**
 * Brings the records of the leaves, stem pieces and flowers of the plants that may have stepped since the last call up
 * to date (GM36). In between, the shader moves them from one engine step to the next by the plants' clocks, which
 * writePlantTable writes. A plant that is gone went in its own step, so its group is written anew. A plant without a
 * step has no size yet and no records. `field` must have been synced with the state. Mutates `field`.
 * @param {GrassField} field
 * @param {Pick<import('../sim/state.mjs').GladeState, 'plants' | 'tick'>} state
 * @param {import('../engine/species.mjs').Species} species
 * @param {number} dt s, a simulation step
 */
export function packDueLeaves(field, { plants: { plant }, tick }, species, dt) {
  const interval = engineInterval(dt);
  // After clearGrassField, with a new species or with other groups no record fits the state.
  const stale = field.packedSpecies !== species || field.groups.length !== interval;
  if (field.groups.length !== interval) {
    field.groups = Array.from({ length: interval }, createGroup);
  }
  const due = dueGroups(field, tick, stale);
  field.packedTick = tick;
  field.packedSpecies = species;
  if (due.length === 0) return;
  field.version++;
  for (const g of due) packGroup(field, g, plant, species, stale);
  field.leafCount = totalOf(field, 'leafCount');
  field.stemCount = totalOf(field, 'stemCount');
  field.flowerCount = totalOf(field, 'flowerCount');
}

/**
 * Brings the records to the present moment: writes where each plant stands, how the wind moves it and how far it is
 * between its last two engine steps into its row of the plant table. Also bounds the height of all that is packed,
 * which has no limit of its own (GE40). `field` must have been synced with `plants`. Mutates `field`.
 * @param {GrassField} field
 * @param {import('../sim/state.mjs').PlantPool} plants
 * @param {import('../engine/species.mjs').Species} species
 * @param {number} intervalS s between two engine steps of a plant
 * @param {number} plantScale `plant_scale`, 1 is real size
 */
export function writePlantTable(field, { owed }, species, intervalS, plantScale) {
  const { count, table: { data }, row, scale, shown: { top, sinceShown, lastClock, lastDt } } = field;
  const { fade_s: fadeSeconds } = species.organs.leaf;
  const mmPerModelMetre = MM_PER_M * plantScale;
  let height = 0;
  for (let i = 0; i < count; i++) {
    const r = row[i];
    const o = r * PLANT_FLOATS;
    writePlacement(data, o, field, i, mmPerModelMetre);
    writePoseClock(sinceShown[r], lastClock[r], lastDt[r] / fadeSeconds, Math.min(1, owed[i] / intervalS), data,
      o + PLANT_CLOCK);
    height = Math.max(height, top[r] * mmPerModelMetre * scale[i]);
  }
  field.heightMm = Math.max(1, Math.ceil(height / HEIGHT_STEP_MM)) * HEIGHT_STEP_MM;
}
