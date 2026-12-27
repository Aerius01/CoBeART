// The renderer's records of stem pieces and flowers, and how the leaves on stem pieces move while these lengthen:
// what they go through in the last step of a plant, as poseLeaves of pose.mjs writes it for the leaves. The vertex
// shader moves along it by the pose clock, and a resting plant keeps its records. Their layout is that of
// render/organ/part-layout.mjs. Allocates only when a plant outgrows its scratch array.

import { smoothstep } from './blade.mjs';
import { fadeAt } from './pose.mjs';

/** Floats per stem piece, per flower and per leaf that poseStepParts writes. */
export const STEP_STEM_FLOATS = 16;
export const STEP_FLOWER_FLOATS = 20;
export const LIFT_FLOATS = 4;

// `rises` holds, for each piece of the plant at hand by its place in `plant.pieces`, how the end of that piece has been
// lifted from the ground by it and all pieces below: at the zero of the pose clock, and over the last step.
const LIFT = 0;
/** By how much the end moved over the step, x, y, z. */
const MOVED = 3;
/** Of the piece that lengthened the most among these: by how much (m), by which share of its length, and its birth. */
const MOST = 6;
const MOST_SHARE = 7;
const MOST_BIRTH = 8;
const RISE_STRIDE = 9;
let rises = new Float64Array(64 * RISE_STRIDE);

/** The place of `piece` in `pieces`, looked for from `hint` on and then from the start. */
function placeOf(pieces, piece, hint) {
  let k = hint;
  while (pieces[k] !== piece) k = k + 1 < pieces.length ? k + 1 : 0;
  return k;
}

/** Fills `rises` for a plant with stem pieces. */
function readRises({ pieces, clock, lastClock, shownClock }, elongationAge) {
  if (pieces.length * RISE_STRIDE > rises.length) rises = new Float64Array(2 * pieces.length * RISE_STRIDE);
  const began = clock - lastClock;
  const earliest = Math.min(began, shownClock);
  for (let k = 0, o = 0; k < pieces.length; k++, o += RISE_STRIDE) {
    const { below, birth, length_m: length, azimuth, splay } = pieces[k];
    if (below === null) {
      rises.fill(0, o, o + RISE_STRIDE);
    } else {
      // On its shoot a piece mostly follows the one below it.
      const from = placeOf(pieces, below, Math.max(0, k - 1)) * RISE_STRIDE;
      for (let i = 0; i < RISE_STRIDE; i++) rises[o + i] = rises[from + i];
    }
    const outward = length * Math.sin(splay);
    const x = outward * Math.cos(azimuth);
    const y = outward * Math.sin(azimuth);
    const z = length * Math.cos(splay);
    if (earliest - birth >= elongationAge) {
      rises[o + LIFT] += x;
      rises[o + LIFT + 1] += y;
      rises[o + LIFT + 2] += z;
      continue;
    }
    const shown = smoothstep((shownClock - birth) / elongationAge);
    rises[o + LIFT] += shown * x;
    rises[o + LIFT + 1] += shown * y;
    rises[o + LIFT + 2] += shown * z;
    const share = smoothstep((clock - birth) / elongationAge) - smoothstep((began - birth) / elongationAge);
    rises[o + MOVED] += share * x;
    rises[o + MOVED + 1] += share * y;
    rises[o + MOVED + 2] += share * z;
    if (share * length > rises[o + MOST]) {
      rises[o + MOST] = share * length;
      rises[o + MOST_SHARE] = share;
      rises[o + MOST_BIRTH] = birth;
    }
  }
}

/**
 * Writes at `o` how what stands on the piece at `k` moves, zeros for -1 or if it does not. The whole movement follows
 * the growth of the piece that lengthened the most, scaled so that it is right at both ends of the step.
 */
function writeLift(out, o, k, shownClock) {
  const at = k * RISE_STRIDE;
  if (k < 0 || rises[at + MOST] === 0) {
    out[o] = 0;
    out[o + 1] = 0;
    out[o + 2] = 0;
    out[o + 3] = 0;
    return;
  }
  const share = rises[at + MOST_SHARE];
  out[o] = rises[at + MOVED] / share;
  out[o + 1] = rises[at + MOVED + 1] / share;
  out[o + 2] = rises[at + MOVED + 2] / share;
  out[o + 3] = rises[at + MOST_BIRTH] - shownClock;
}

/** Writes from `o` on the base and movement of what stands on the piece at `k` in a shoot, or on the ground for -1. */
function writeStand(out, o, { base }, k, shownClock) {
  const at = k * RISE_STRIDE;
  for (let i = 0; i < 3; i++) out[o + i] = base[i] + (k < 0 ? 0 : rises[at + LIFT + i]);
  writeLift(out, o + 4, k, shownClock);
}

/** Writes at `o` the health before and after the step, the fade and the row. */
function writeState(out, o, { prevHealth, health, fadeStart }, time, fadeSeconds, row) {
  out[o] = prevHealth;
  out[o + 1] = health;
  out[o + 2] = fadeAt(fadeStart, time, fadeSeconds);
  out[o + 3] = row;
}

/** Writes the stem pieces from record `index` on and returns how high they reach, m. */
function stepStems({ pieces, time, shownClock }, { fade_s: fadeSeconds }, row, out, index) {
  let top = 0;
  let below = 0;
  for (let k = 0, o = index * STEP_STEM_FLOATS; k < pieces.length; k++, o += STEP_STEM_FLOATS) {
    const piece = pieces[k];
    if (piece.below !== null) below = placeOf(pieces, piece.below, Math.max(0, k - 1));
    writeStand(out, o, piece.shoot, piece.below === null ? -1 : below, shownClock);
    const outward = Math.sin(piece.splay);
    out[o + 3] = piece.birth - shownClock;
    out[o + 8] = outward * Math.cos(piece.azimuth);
    out[o + 9] = outward * Math.sin(piece.azimuth);
    out[o + 10] = piece.length_m;
    out[o + 11] = piece.thickness_m;
    writeState(out, o + 12, piece, time, fadeSeconds, row);
    top = Math.max(top, out[o + 2] + piece.length_m * Math.cos(piece.splay));
  }
  return top;
}

/** Writes the flowers from record `index` on and returns how high they reach, m. */
function stepFlowers({ shoots, pieces, time, shownClock }, { fade_s: fadeSeconds, radius_m: radius }, row, out, index) {
  let top = 0;
  let below = 0;
  let o = index * STEP_FLOWER_FLOATS;
  for (const { symbol, flowers } of shoots) {
    for (const flower of flowers) {
      if (flower.below !== null) below = placeOf(pieces, flower.below, below);
      writeStand(out, o, symbol, flower.below === null ? -1 : below, shownClock);
      const outward = Math.sin(flower.splay);
      out[o + 3] = flower.birth - shownClock;
      out[o + 8] = outward * Math.cos(flower.azimuth);
      out[o + 9] = outward * Math.sin(flower.azimuth);
      out[o + 10] = flower.stalk_m;
      out[o + 11] = flower.turn;
      writeState(out, o + 12, flower, time, fadeSeconds, row);
      out[o + 16] = flower.size;
      out[o + 17] = flower.phase;
      out[o + 18] = 0;
      out[o + 19] = 0;
      top = Math.max(top, out[o + 2] + flower.stalk_m * Math.cos(flower.splay) + radius * Math.sqrt(flower.size));
      o += STEP_FLOWER_FLOATS;
    }
  }
  return top;
}

/** Writes from record `index` on how each leaf moves, in the order of poseLeaves. */
function stepLeaves({ leaves, pieces, shownClock }, out, index) {
  let below = 0;
  for (let k = 0, o = index * LIFT_FLOATS; k < leaves.length; k++, o += LIFT_FLOATS) {
    const piece = leaves[k].below;
    if (piece !== null) below = placeOf(pieces, piece, below);
    writeLift(out, o, piece === null ? -1 : below, shownClock);
  }
}

/** Throws unless `count` records from `index` on fit. */
function checkRoom(out, floats, index, count, name) {
  if ((index + count) * floats > out.length) {
    throw new Error(`poseStepParts: record ${index + count - 1} of the ${name} does not fit ${out.length} floats; ` +
      `allocate ${floats} per record`);
  }
}

/**
 * Where poseStepParts writes: for each kind the array and the first record.
 * @typedef {object} StepParts
 * @property {Float32Array} stems
 * @property {number} stemCount
 * @property {Float32Array} flowers
 * @property {number} flowerCount
 * @property {Float32Array} lifts written only for a species with stem pieces
 * @property {number} liftCount
 */

/**
 * Writes every stem piece in string order, every flower in the order of `plant.flowers` and, for a species with stem
 * pieces, how every leaf moves, in the order of poseLeaves, over the last step. Births and fades count as there.
 * @param {import('./plant.mjs').Plant} plant
 * @param {import('./species.mjs').Species} species
 * @param {number} row the plant's row in the plant table
 * @param {Readonly<StepParts>} out its arrays are written from the counts on; the counts stay
 * @returns {number} how high above the ground its stem pieces and flowers can reach in the step, m; 0 without any
 */
export function poseStepParts(plant, species, row, out) {
  const { pieces, flowers, leaves } = plant;
  const { stem, flower } = species.organs;
  checkRoom(out.stems, STEP_STEM_FLOATS, out.stemCount, pieces.length, 'stems');
  checkRoom(out.flowers, STEP_FLOWER_FLOATS, out.flowerCount, flowers.length, 'flowers');
  if (pieces.length > 0) readRises(plant, stem.elongation_age);
  if (stem !== undefined) {
    checkRoom(out.lifts, LIFT_FLOATS, out.liftCount, leaves.length, 'lifts');
    stepLeaves(plant, out.lifts, out.liftCount);
  }
  const stemTop = pieces.length > 0 ? stepStems(plant, stem, row, out.stems, out.stemCount) : 0;
  if (flowers.length === 0) return stemTop;
  return Math.max(stemTop, stepFlowers(plant, flower, row, out.flowers, out.flowerCount));
}
