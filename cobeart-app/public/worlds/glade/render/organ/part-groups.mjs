// Groups of records (part-layout.mjs PartGroup): which arrays one has, how these grow, and how the leaves, stem pieces
// and flowers of a plant are appended to it. Pure module: no DOM, no WebGL. The functions that take a group mutate only
// that group.
import { leafCount } from '../../engine/plant.mjs';
import { poseLeaves } from '../../engine/pose.mjs';
import { poseStepParts } from '../../engine/pose-parts.mjs';
import { drawsFlowers } from '../../engine/species.mjs';
import { recordCounts, writeRecords } from '../../growth/drawing.mjs';
import { LEAF_BIRTHS, LEAF_FLOATS } from './leaf-layout.mjs';
import {
  FLOWER_RECORD_FLOATS, LIFT_BIRTHS, LIFT_FLOATS, PART_BIRTHS, STEM_RECORD_FLOATS,
} from './part-layout.mjs';

/** @typedef {import('./part-layout.mjs').PartGroup} PartGroup */
/** @typedef {import('../../engine/species.mjs').Species} Species */

const INITIAL_CAPACITY = 512;

/**
 * The arrays of a group with their floats per record, where it counts them and the slots that hold births. The lists of
 * slots are not frozen: field.mjs reads them for every record it ages, and that took 4% longer with frozen ones.
 */
export const RECORD_KINDS = /** @type {const} */ ({
  records: { floats: LEAF_FLOATS, count: 'leafCount', births: LEAF_BIRTHS },
  lifts: { floats: LIFT_FLOATS, count: 'liftCount', births: LIFT_BIRTHS },
  stems: { floats: STEM_RECORD_FLOATS, count: 'stemCount', births: PART_BIRTHS },
  flowers: { floats: FLOWER_RECORD_FLOATS, count: 'flowerCount', births: PART_BIRTHS },
});
/** @typedef {keyof typeof RECORD_KINDS} RecordKey */

/**
 * The arrays of a group that has no records yet. Those of parts get room with the first one.
 * @returns {Record<RecordKey, Float32Array>}
 */
export const createRecords = () => ({
  records: new Float32Array(INITIAL_CAPACITY * LEAF_FLOATS), lifts: new Float32Array(0),
  stems: new Float32Array(0), flowers: new Float32Array(0),
});

/** @returns {PartGroup} an empty one */
export const createGroup = () => ({
  ...createRecords(), leafCount: 0, liftCount: 0, stemCount: 0, flowerCount: 0, version: 0,
});

/**
 * Drops the records of `group` but keeps their room.
 * @param {PartGroup} group changed in place
 */
export function emptyGroup(group) {
  for (const { count } of Object.values(RECORD_KINDS)) group[count] = 0;
}

/**
 * Whether any of the groups has something to draw.
 * @param {readonly PartGroup[]} groups
 */
export const hasRecords = (groups) =>
  groups.some(({ leafCount: leaves, stemCount, flowerCount }) => leaves + stemCount + flowerCount > 0);

/**
 * Makes room in `group` for `count` more records of the kind `key`, by doubling.
 * @param {PartGroup} group changed in place
 * @param {RecordKey} key
 * @param {number} count
 */
export function reserveRecords(group, key, count) {
  const { floats, count: counted } = RECORD_KINDS[key];
  const needed = (group[counted] + count) * floats;
  if (needed <= group[key].length) return;
  let length = group[key].length || INITIAL_CAPACITY * floats;
  while (length < needed) length *= 2;
  const records = new Float32Array(length);
  records.set(group[key]);
  group[key] = records;
}

/**
 * Whether plants of the species can have stem pieces or drawn flowers.
 * @param {Species} species
 */
export const hasDrawnParts = (species) => species.organs.stem !== undefined || drawsFlowers(species);

/**
 * How many lifts go with so many leaves: only stem pieces move leaves.
 * @param {Species} species
 * @param {number} leaves
 */
export const liftsOf = ({ organs: { stem } }, leaves) => (stem === undefined ? 0 : leaves);

/**
 * Appends the records of a plant's leaves, stem pieces and drawn flowers and how its leaves move, posed anew.
 * @param {PartGroup} group changed in place
 * @param {import('../../engine/plant.mjs').Plant} plant
 * @param {Species} species
 * @param {number} row the plant's row in the plant table
 * @returns {number} how far above its base its stem pieces and drawn flowers reach, model metres; 0 without any
 */
export function appendRecords(group, plant, species, row) {
  const leaves = leafCount(plant);
  let top = 0;
  reserveRecords(group, 'records', leaves);
  poseLeaves(plant, species, row, group.records, group.leafCount);
  if (hasDrawnParts(species)) {
    const lifts = liftsOf(species, leaves);
    reserveRecords(group, 'lifts', lifts);
    reserveRecords(group, 'stems', plant.pieces.length);
    reserveRecords(group, 'flowers', plant.flowers.length);
    top = poseStepParts(plant, species, row, group);
    group.liftCount += lifts;
    group.stemCount += plant.pieces.length;
    // Those of an undrawn flower on a species with stems are written but not counted: not uploaded, so no stalk either.
    group.flowerCount += drawsFlowers(species) ? plant.flowers.length : 0;
  }
  group.leafCount += leaves;
  return top;
}

/**
 * Appends all records of a plant of the new growth engine.
 * @param {PartGroup} group changed in place
 * @param {import('../../growth/drawing.mjs').Drawing} drawing of the plant
 * @param {import('../../growth/drawing.mjs').DrawnLook} look growthLook of its species
 * @param {number} row the plant's row in the plant table
 * @returns {number} how high above its base the plant can reach, model metres; 0 if nothing is to be drawn
 */
export function appendDrawing(group, drawing, look, row) {
  const { leaves, stems, flowers } = recordCounts(drawing, look);
  reserveRecords(group, 'records', leaves);
  reserveRecords(group, 'lifts', leaves);
  reserveRecords(group, 'stems', stems);
  reserveRecords(group, 'flowers', flowers);
  const top = writeRecords(drawing, look, row, group);
  group.leafCount += leaves;
  group.liftCount += leaves;
  group.stemCount += stems;
  group.flowerCount += flowers;
  return top;
}
