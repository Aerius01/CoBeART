// The renderer's leaf records from a plant (GE3, GE23, GE27, GE38, GM36). A record holds what
// its leaf goes through in the last step of its plant, from the state before that step to the state after it; the
// vertex shader moves along it with the few numbers of writePoseClock, which change every frame. Of a resting plant
// (GM38) nothing changes but the time, which the pose clock tells, so its records stay those of its last full step. The
// 28 floats are the layout of render/organ/leaf-layout.mjs. Allocates nothing per leaf.
// Reading the leaf objects of thousands of plants costs far more than the arithmetic, so poseLeaves reads the packed
// copy `plant.pose` of this module. Flowers have no record here: they only count in the lean of their shoot, as leaves
// do that stand before its first stem piece.
// Where the leaves on stem pieces stand it takes from the objects (liftLeaves), of plants that have pieces. How they
// move while these lengthen has a record of its own, by poseStepParts of pose-parts.mjs.

import { smoothstep } from './blade.mjs';
import { livesByWorth } from './plant-index.mjs';
import { DROPPED_BEFORE, DROPPED_LAST, JUST_DROPPED, NOT_DROPPED, flowerOf, stemOf } from './species.mjs';
import { createStand, isOnPieceOf, standOn } from './stems.mjs';
import { isAlive } from './string.mjs';

/** Floats per leaf record. */
export const LEAF_FLOATS = 28;
/** Where the three enclosing leaves start in a record, four floats apart. */
const ENCLOSERS = 16;
const HALF_PI = Math.PI / 2;
/** Phyllochrons by which a clock may fall short of a birth it reaches. */
const CLOCK_TOLERANCE = 1e-9;
/** The fade of a leaf that has not withered: so far below 0 that no time on the pose clock makes it fade. */
const NOT_FADING = -1e6;

// plant.pose holds, shoot by shoot, these numbers of the shoot and then those of each of its leaves in birth order,
// then the same of each of its flowers, of which the first four, LEAF_SHEATH and LEAF_ROLE count.
const SHOOT_LEAVES = 0;
const SHOOT_X = 1;
const SHOOT_Y = 2;
const SHOOT_Z = 3;
const SHOOT_AZIMUTH = 4;
const SHOOT_SPLAY = 5;
const SHOOT_FLOWERS = 6;
const SHOOT_STRIDE = 7;
const LEAF_BIRTH = 0;
/** Infinity until the leaf has withered. */
const LEAF_FADE_START = 1;
const LEAF_PREV_HEALTH = 2;
const LEAF_HEALTH = 3;
const LEAF_SCALE = 4;
const LEAF_AZIMUTH = 5;
/** For a flower 1, so that its share in the lean grows with its age as a leaf's does. */
const LEAF_SHEATH = 6;
const LEAF_PHASE = 7;
const LEAF_VARIANT = 8;
const LEAF_ANGLE_OFFSET = 9;
/** The part it has in the lean of its shoot, one of the four below. */
const LEAF_ROLE = 10;
const LEAF_STRIDE = 11;

// The numbers of `dropped` (species.mjs), as an organ's drop decides its role, unless it stands on a stem piece of its
// shoot, which does not lean: its role is then ABSENT.
const COUNTS = NOT_DROPPED;
/** It leaves the lean over the step. */
const GOES = JUST_DROPPED;
const ABSENT = DROPPED_BEFORE;
/** It counts on while it withers, as nothing else is left to lean the shoot. */
const LASTS = DROPPED_LAST;

/**
 * The leaves of a shoot, in birth order, and then its flowers at one moment of the step, from 0 (before it) to 1 (after
 * it): the length of each sheath so far and each fade. Grown when a shoot outgrows it.
 */
const createMoment = (alpha, size) => ({ alpha, sheaths: new Float64Array(size), fades: new Float64Array(size) });
const createMoments = (size) => [0, 0.25, 0.5, 0.75, 1].map((alpha) => createMoment(alpha, size));
/** Where in the moments the start, the middle and the end of the step lie. */
const BEFORE = 0;
const MIDWAY = 2;
const AFTER = 4;
let moments = createMoments(64);
/** Per leaf of the shoot in the moments the stem piece it stands on, by its seq; 0 without one, as between two uses. */
let stretches = new Int32Array(64);
const stand = createStand();

function reserveScratch(count) {
  if (count <= stretches.length) return;
  moments = createMoments(2 * count);
  stretches = new Int32Array(2 * count);
}

/**
 * The older leaf whose sheath holds a blade up the most: a sheath longer than `own` raises the blade by the difference,
 * less the share by which its leaf has faded. A leaf on another stem piece holds up none.
 * @param {number} k entry of the leaf in the arrays, which hold the leaves of its shoot from the oldest on
 * @param {ArrayLike<number>} sheaths their sheath lengths
 * @param {ArrayLike<number>} fades
 * @param {ArrayLike<number>} pieces a number for the piece each stands on
 * @returns {number} its entry, or -1 if none raises the blade
 */
export function encloserOf(k, sheaths, fades, pieces) {
  let encloser = -1;
  let most = 0;
  for (let j = 0; j < k; j++) {
    const raised = (sheaths[j] - sheaths[k]) * (1 - fades[j]);
    if (raised > most && pieces[j] === pieces[k]) {
      most = raised;
      encloser = j;
    }
  }
  return encloser;
}

/** Writes at `p` the health and fading of an organ of `shoot`, its `S`, or null in a plant without stem pieces. */
function writeHealth(pose, p, shoot, { fadeStart, prevHealth, health, dropped, below }) {
  pose[p + LEAF_FADE_START] = fadeStart;
  pose[p + LEAF_PREV_HEALTH] = prevHealth;
  pose[p + LEAF_HEALTH] = health;
  pose[p + LEAF_ROLE] = shoot !== null && isOnPieceOf(shoot, below) ? ABSENT : dropped;
}

/** Writes the flowers of a shoot from `o` on and returns where they end. `shoot` as for writeHealth. */
function snapshotFlowers(pose, o, shoot, flowers) {
  let p = o;
  for (const flower of flowers) {
    pose[p + LEAF_BIRTH] = flower.birth;
    pose[p + LEAF_SHEATH] = 1;
    writeHealth(pose, p, shoot, flower);
    p += LEAF_STRIDE;
  }
  return p;
}

/**
 * Rebuilds `plant.pose` from the plant's shoots, leaves and flowers. Whatever adds or removes one of these calls this
 * before the next pose.
 * @param {import('./plant.mjs').Plant} plant
 */
export function snapshotPose(plant) {
  const { flowering } = plant;
  const organs = plant.leaves.length + (flowering ? plant.flowers.length : 0);
  const size = plant.shoots.length * SHOOT_STRIDE + organs * LEAF_STRIDE;
  if (plant.pose.length !== size) plant.pose = new Float64Array(size);
  const { pose } = plant;
  let o = 0;
  for (const { symbol, leaves, flowers } of plant.shoots) {
    const { base, azimuth, splay } = symbol;
    const shoot = plant.stemmed ? symbol : null;
    pose[o + SHOOT_LEAVES] = leaves.length;
    pose[o + SHOOT_X] = base[0];
    pose[o + SHOOT_Y] = base[1];
    pose[o + SHOOT_Z] = base[2];
    pose[o + SHOOT_AZIMUTH] = azimuth;
    pose[o + SHOOT_SPLAY] = splay;
    pose[o + SHOOT_FLOWERS] = flowering ? flowers.length : 0;
    o += SHOOT_STRIDE;
    for (const leaf of leaves) {
      pose[o + LEAF_BIRTH] = leaf.birth;
      writeHealth(pose, o, shoot, leaf);
      pose[o + LEAF_SCALE] = leaf.scale;
      pose[o + LEAF_AZIMUTH] = leaf.azimuth;
      pose[o + LEAF_SHEATH] = leaf.sheath_m;
      pose[o + LEAF_PHASE] = leaf.phase;
      pose[o + LEAF_VARIANT] = leaf.variant;
      pose[o + LEAF_ANGLE_OFFSET] = leaf.angle_offset;
      o += LEAF_STRIDE;
    }
    if (flowering) o = snapshotFlowers(pose, o, shoot, flowers);
  }
}

/**
 * Writes from `o` on the health and fading of `organs`, in birth order; only up to the oldest living one if `inOrder`.
 */
function refreshOrgans(pose, o, shoot, organs, inOrder) {
  for (let k = 0; k < organs.length; k++) {
    writeHealth(pose, o + k * LEAF_STRIDE, shoot, organs[k]);
    if (inOrder && isAlive(organs[k])) return;
  }
}

/**
 * Brings the health and fading in `plant.pose` up to date; enough while the plant has the same leaves and flowers as
 * when it was built. Unless it lives by worth, those of a shoot wilt and end from the oldest on, so only those up to
 * the oldest living one are read.
 * @param {import('./plant.mjs').Plant} plant
 */
export function refreshHealth(plant) {
  const { shoots, stemmed, pose } = plant;
  const inOrder = !livesByWorth(plant);
  let o = 0;
  for (const { symbol, leaves, flowers } of shoots) {
    const shoot = stemmed ? symbol : null;
    o += SHOOT_STRIDE;
    refreshOrgans(pose, o, shoot, leaves, inOrder);
    o += leaves.length * LEAF_STRIDE;
    refreshOrgans(pose, o, shoot, flowers, inOrder);
    o += flowers.length * LEAF_STRIDE;
  }
}

/**
 * Mean health of a shoot, by the weights of its leaves and flowers. Without weight (all newborn, or all faded out) the
 * plain mean keeps the lean where the weighted one ends. Without any that count, the last of them died of shortage,
 * at 0.
 */
const meanHealth = (weights, weighted, count, sum) => (weights > 0 ? weighted / weights : count > 0 ? sum / count : 0);

/** Reads the shoot whose leaves start at `first`, `count` leaves and flowers, into `moment`. */
function readMoment({ alpha, sheaths, fades }, plant, first, leafCount, count, elongationAge, fadeSeconds,
  flowerFadeSeconds) {
  const { pose } = plant;
  // Ages run on the plant's clock of phyllochrons, fades in seconds.
  const clock = plant.clock - (1 - alpha) * plant.lastClock;
  const time = plant.time - (1 - alpha) * plant.lastDt;
  for (let k = 0, p = first; k < count; k++, p += LEAF_STRIDE) {
    const seconds = k < leafCount ? fadeSeconds : flowerFadeSeconds;
    sheaths[k] = pose[p + LEAF_SHEATH] * smoothstep((clock - pose[p + LEAF_BIRTH]) / elongationAge);
    fades[k] = Math.min(1, Math.max(0, (time - pose[p + LEAF_FADE_START]) / seconds));
  }
}

/**
 * Mean health of the shoot read into `moment`, over those of its `total` leaves and flowers that stand before its first
 * stem piece. When the last of these is dropped, it goes on counting while it withers, so that the lean follows it.
 */
function healthAt({ alpha, sheaths, fades }, plant, first, total, elongationAge) {
  const { pose } = plant;
  const clock = plant.clock - (1 - alpha) * plant.lastClock;
  let weights = 0;
  let weighted = 0;
  let count = 0;
  let sum = 0;
  // The same of those that go.
  let goingWeights = 0;
  let goingWeighted = 0;
  let going = 0;
  let goingSum = 0;
  for (let k = 0, p = first; k < total; k++, p += LEAF_STRIDE) {
    const role = pose[p + LEAF_ROLE];
    if (role === ABSENT || pose[p + LEAF_BIRTH] > clock + CLOCK_TOLERANCE) continue;
    const sheath = pose[p + LEAF_SHEATH];
    // A leaf on a stem piece may have no sheath.
    const grown = sheath > 0 ? sheaths[k] / sheath : smoothstep((clock - pose[p + LEAF_BIRTH]) / elongationAge);
    const weight = grown * (1 - fades[k]);
    const health = pose[p + LEAF_PREV_HEALTH] + (pose[p + LEAF_HEALTH] - pose[p + LEAF_PREV_HEALTH]) * alpha;
    if (role === COUNTS || role === LASTS) {
      weights += weight;
      weighted += weight * health;
      count++;
      sum += health;
    } else if (role === GOES) {
      goingWeights += weight;
      goingWeighted += weight * health;
      going++;
      goingSum += health;
    }
  }
  const staying = meanHealth(weights, weighted, count, sum);
  if (going === 0) return staying;
  // Dropped leaves leave the lean evenly over the step that drops them, so that the shoot does not jump (GM21).
  const all = meanHealth(weights + goingWeights, weighted + goingWeighted, count + going, sum + goingSum);
  return all + (staying - all) * alpha;
}

/** Whether every leaf and flower of the shoot is in full health over the whole step and none is dropped or fading. */
function isSound(pose, first, end) {
  for (let p = first; p < end; p += LEAF_STRIDE) {
    if (pose[p + LEAF_PREV_HEALTH] !== 1 || pose[p + LEAF_HEALTH] !== 1 || pose[p + LEAF_ROLE] !== COUNTS ||
        pose[p + LEAF_FADE_START] !== Infinity) return false;
  }
  return true;
}

/** The older leaf that encloses leaf `k` of the shoot at `moment`, or -1. */
const encloserAt = ({ sheaths, fades }, k) => encloserOf(k, sheaths, fades, stretches);

/** How far the shoot's leaf `j` holds up leaf `k` at `moment`, m; 0 for -1. */
const raisedBy = ({ sheaths, fades }, j, k) => (j < 0 ? 0 : Math.max(0, (sheaths[j] - sheaths[k]) * (1 - fades[j])));

/**
 * The leaf older than leaf `k` that, for a part of the step only, holds it up the furthest above `one` and `other`,
 * looked for in the moments read between its ends; -1 if there is none.
 */
function encloserBetween(k, one, other) {
  let between = -1;
  let most = 0;
  for (let m = 1; m < moments.length - 1; m++) {
    const known = Math.max(raisedBy(moments[m], one, k), raisedBy(moments[m], other, k));
    for (let j = 0; j < k; j++) {
      const above = raisedBy(moments[m], j, k) - known;
      if (above > most && stretches[j] === stretches[k]) {
        most = above;
        between = j;
      }
    }
  }
  return between;
}

/** Sine of a shoot's lean from upright at a mean health; the lean stops at horizontal. */
const outwardAt = (splay, lean, health) => Math.sin(Math.min(HALF_PI, splay + lean * (1 - health)));

/** The share an organ has faded at `time`, not capped: below 0 before it begins. */
export const fadeAt = (fadeStart, time, fadeSeconds) =>
  (fadeStart === Infinity ? NOT_FADING : (time - fadeStart) / fadeSeconds);

/** Writes at `o` the sheath, birth and fade of the shoot's leaf `k`, or zeros for -1. */
function writeEncloser(out, o, { pose, shownClock, time }, first, k, fadeSeconds) {
  if (k < 0) {
    out[o] = 0;
    out[o + 1] = 0;
    out[o + 2] = 0;
    return;
  }
  const p = first + k * LEAF_STRIDE;
  out[o] = pose[p + LEAF_SHEATH];
  out[o + 1] = pose[p + LEAF_BIRTH] - shownClock;
  out[o + 2] = fadeAt(pose[p + LEAF_FADE_START], time, fadeSeconds);
}

/**
 * Writes the enclosing leaves of a shoot of sound, full-grown leaves, where the longest older sheath encloses all the
 * way.
 */
function encloseStill({ pose, shownClock }, first, leafCount, out, o) {
  let longest = first;
  for (let k = 0, p = first; k < leafCount; k++, p += LEAF_STRIDE, o += LEAF_FLOATS) {
    for (let i = o + ENCLOSERS; i < o + LEAF_FLOATS; i++) out[i] = 0;
    if (pose[longest + LEAF_SHEATH] <= pose[p + LEAF_SHEATH]) {
      longest = p;
      continue;
    }
    out[o + ENCLOSERS] = pose[longest + LEAF_SHEATH];
    out[o + ENCLOSERS + 1] = pose[longest + LEAF_BIRTH] - shownClock;
    out[o + ENCLOSERS + 2] = NOT_FADING;
  }
}

/** Writes the enclosing leaves of any shoot, once all its moments are read. */
function encloseMoving(plant, first, leafCount, fadeSeconds, out, o) {
  for (let k = 0; k < leafCount; k++, o += LEAF_FLOATS) {
    const before = encloserAt(moments[BEFORE], k);
    const after = encloserAt(moments[AFTER], k);
    writeEncloser(out, o + ENCLOSERS, plant, first, before, fadeSeconds);
    writeEncloser(out, o + ENCLOSERS + 4, plant, first, after, fadeSeconds);
    writeEncloser(out, o + ENCLOSERS + 8, plant, first, encloserBetween(k, before, after), fadeSeconds);
  }
}

/**
 * Corrects the records of the leaves that stand on stem pieces, which the pose knows nothing of: the axis, and the base
 * at the zero of the pose clock, the end of the step. The axis is that of the piece, which does not lean; a leaf before
 * its shoot's first piece keeps the axis of the shoot.
 */
function liftLeaves({ shoots, shownClock }, { elongation_age: elongationAge }, out, index) {
  let o = index * LEAF_FLOATS;
  for (const { symbol, leaves } of shoots) {
    for (const { below } of leaves) {
      if (below !== null) {
        const { base, azimuth, splay } = standOn(symbol, below, shownClock, elongationAge, stand);
        out[o] = base[0];
        out[o + 1] = base[1];
        out[o + 2] = base[2];
        if (isOnPieceOf(symbol, below)) {
          out[o + 8] = azimuth;
          out[o + 9] = out[o + 10] = out[o + 11] = Math.sin(splay);
        }
      }
      o += LEAF_FLOATS;
    }
  }
}

/**
 * Writes every leaf of the plant, shoot by shoot in birth order, over the last step. Births are relative to the plant's
 * `shownClock`, so that they stay exact in float32 at any age; writePoseClock counts from the same moment. Of the
 * older leaves whose sheaths hold a blade up, a record has the one that does so the most before the step, the one that
 * does so after it and one that does so in between. A leaf the step built is born at its end and stays hidden until
 * then.
 * @param {import('./plant.mjs').Plant} plant
 * @param {import('./species.mjs').Species} species
 * @param {number} row the plant's row in the plant table
 * @param {Float32Array} out
 * @param {number} index first record to write
 * @returns {number} the record after the last one written
 */
export function poseLeaves(plant, species, row, out, index) {
  const { fade_s: fadeSeconds, reference: { sheath_m: referenceSheath, elongation_age: elongationAge } } =
    species.organs.leaf;
  const lean = (species.shoot_lean_deg * Math.PI) / 180;
  const { pose, clock, shownClock, time } = plant;
  const flowerFadeSeconds = plant.flowering ? flowerOf(species).fade_s : fadeSeconds;
  const last = index + plant.leaves.length;
  if (last * LEAF_FLOATS > out.length) {
    throw new Error(`poseLeaves: record ${last - 1} does not fit ${out.length} floats; allocate ` +
      `${LEAF_FLOATS} per leaf, leafCount(plant) per plant`);
  }
  // No leaf born later was full grown when the step began.
  const grownBefore = clock - plant.lastClock - elongationAge;
  let o = index * LEAF_FLOATS;
  for (let shoot = 0, end = 0; shoot < pose.length; shoot = end) {
    const leafCount = pose[shoot + SHOOT_LEAVES];
    const count = leafCount + pose[shoot + SHOOT_FLOWERS];
    const first = shoot + SHOOT_STRIDE;
    const leavesEnd = first + leafCount * LEAF_STRIDE;
    end = first + count * LEAF_STRIDE;
    if (leafCount === 0) continue;
    const splay = pose[shoot + SHOOT_SPLAY];
    const sound = isSound(pose, first, end);
    let outwardBefore = outwardAt(splay, lean, 1);
    let outwardMidway = outwardBefore;
    let outwardAfter = outwardBefore;
    // Most shoots are sound and full grown, and nothing in them moves.
    if (!plant.stemmed && sound && pose[leavesEnd - LEAF_STRIDE + LEAF_BIRTH] <= grownBefore) {
      encloseStill(plant, first, leafCount, out, o);
    } else {
      reserveScratch(count);
      for (const moment of moments) {
        readMoment(moment, plant, first, leafCount, count, elongationAge, fadeSeconds, flowerFadeSeconds);
      }
      if (plant.stemmed) {
        const oldest = o / LEAF_FLOATS - index;
        for (let k = 0; k < leafCount; k++) stretches[k] = plant.leaves[oldest + k].below?.seq ?? 0;
      }
      encloseMoving(plant, first, leafCount, fadeSeconds, out, o);
      if (plant.stemmed) stretches.fill(0, 0, leafCount);
    }
    if (!sound) {
      outwardBefore = outwardAt(splay, lean, healthAt(moments[BEFORE], plant, first, count, elongationAge));
      outwardMidway = outwardAt(splay, lean, healthAt(moments[MIDWAY], plant, first, count, elongationAge));
      outwardAfter = outwardAt(splay, lean, healthAt(moments[AFTER], plant, first, count, elongationAge));
    }
    for (let p = first; p < leavesEnd; p += LEAF_STRIDE, o += LEAF_FLOATS) {
      const scale = pose[p + LEAF_SCALE];
      out[o] = pose[shoot + SHOOT_X];
      out[o + 1] = pose[shoot + SHOOT_Y];
      out[o + 2] = pose[shoot + SHOOT_Z];
      out[o + 3] = scale;
      out[o + 4] = pose[p + LEAF_AZIMUTH];
      out[o + 5] = pose[p + LEAF_ANGLE_OFFSET];
      out[o + 6] = pose[p + LEAF_BIRTH] - shownClock;
      out[o + 7] = pose[p + LEAF_SHEATH] - scale * referenceSheath;
      out[o + 8] = pose[shoot + SHOOT_AZIMUTH];
      out[o + 9] = outwardBefore;
      out[o + 10] = outwardMidway;
      out[o + 11] = outwardAfter;
      out[o + 12] = pose[p + LEAF_PREV_HEALTH];
      out[o + 13] = pose[p + LEAF_HEALTH];
      out[o + 14] = fadeAt(pose[p + LEAF_FADE_START], time, fadeSeconds);
      out[o + 15] = pose[p + LEAF_PHASE];
      out[o + 19] = row;
      out[o + 23] = pose[p + LEAF_VARIANT];
      out[o + 27] = 0;
    }
  }
  if (plant.stemmed) liftLeaves(plant, stemOf(species), out, index);
  return last;
}

/**
 * Writes the three numbers that place all of a plant's records within its last step: its clock (P), counted from
 * `shownClock`, `alpha`, and its fade clock (shares of fade_s), counted from the end of the step.
 * @param {number} sinceShown P, how far the plant's clock has come since `shownClock`: 0 unless it rests
 * @param {number} clockStep P, how far the step moved the plant's clock (`lastClock`)
 * @param {number} fadeStep how much a leaf fades in that step (`lastDt` over fade_s)
 * @param {number} alpha in [0, 1], from the state before the step (0) to the state after it (1)
 * @param {Float32Array} out
 * @param {number} o
 */
export function writePoseClock(sinceShown, clockStep, fadeStep, alpha, out, o) {
  if (!(alpha >= 0 && alpha <= 1)) throw new Error(`writePoseClock: alpha is ${alpha}; give a number from 0 to 1`);
  out[o] = sinceShown + (alpha - 1) * clockStep;
  out[o + 1] = alpha;
  out[o + 2] = (alpha - 1) * fadeStep;
}
