// The renderer's leaf records from a plant (GE3, GE23, GE27, GE38, GM36). A record is written once per step of its
// plant and holds what its leaf goes through from the state before that step to the state after it; the vertex shader
// moves along it with the few numbers of writePoseClock, which change every frame. The 28 floats are the layout of
// render/organ/leaf-layout.mjs. Allocates nothing per leaf.
// Reading the leaf objects of thousands of plants costs far more than the arithmetic, so poseLeaves reads the packed
// copy `plant.pose` of this module.

import { smoothstep } from './blade.mjs';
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

// plant.pose holds, shoot by shoot, these numbers of the shoot and then those of each of its leaves in birth order.
const SHOOT_LEAVES = 0;
const SHOOT_X = 1;
const SHOOT_Y = 2;
const SHOOT_Z = 3;
const SHOOT_AZIMUTH = 4;
const SHOOT_SPLAY = 5;
const SHOOT_STRIDE = 6;
const LEAF_BIRTH = 0;
/** Infinity until the leaf has withered. */
const LEAF_FADE_START = 1;
const LEAF_PREV_HEALTH = 2;
const LEAF_HEALTH = 3;
const LEAF_SCALE = 4;
const LEAF_AZIMUTH = 5;
const LEAF_SHEATH = 6;
const LEAF_PHASE = 7;
const LEAF_VARIANT = 8;
const LEAF_ANGLE_OFFSET = 9;
/** The leaf's `dropped`. */
const LEAF_DROPPED = 10;
const LEAF_STRIDE = 11;

/**
 * The leaves of a shoot, in birth order, at one moment of the step, from 0 (before it) to 1 (after it): the length of
 * each sheath so far and each fade. Grown when a shoot outgrows it.
 */
const createMoment = (alpha, size) => ({ alpha, sheaths: new Float64Array(size), fades: new Float64Array(size) });
const createMoments = (size) => [0, 0.25, 0.5, 0.75, 1].map((alpha) => createMoment(alpha, size));
/** Where in the moments the start, the middle and the end of the step lie. */
const BEFORE = 0;
const MIDWAY = 2;
const AFTER = 4;
let moments = createMoments(64);

function reserveScratch(count) {
  if (count > moments[BEFORE].sheaths.length) moments = createMoments(2 * count);
}

/**
 * The older leaf whose sheath holds a blade up the most: a sheath longer than `own` raises the blade by the difference,
 * less the share by which its leaf has faded.
 * @param {number} own the leaf's sheath length
 * @param {ArrayLike<number>} olderSheaths sheath lengths of the older leaves of the shoot
 * @param {ArrayLike<number>} olderFades their fades
 * @param {number} count entries of the two arrays that are older leaves
 * @returns {number} its entry, or -1 if none raises the blade
 */
export function encloserOf(own, olderSheaths, olderFades, count) {
  let encloser = -1;
  let most = 0;
  for (let k = 0; k < count; k++) {
    const raised = (olderSheaths[k] - own) * (1 - olderFades[k]);
    if (raised > most) {
      most = raised;
      encloser = k;
    }
  }
  return encloser;
}

/**
 * Rebuilds `plant.pose` from the plant's shoots and leaves. Whatever adds or removes leaves calls this before the
 * next pose.
 * @param {import('./plant.mjs').Plant} plant
 */
export function snapshotPose(plant) {
  const size = plant.shoots.length * SHOOT_STRIDE + plant.leaves.length * LEAF_STRIDE;
  if (plant.pose.length !== size) plant.pose = new Float64Array(size);
  const { pose } = plant;
  let o = 0;
  for (const { symbol: { base, azimuth, splay }, leaves } of plant.shoots) {
    pose[o + SHOOT_LEAVES] = leaves.length;
    pose[o + SHOOT_X] = base[0];
    pose[o + SHOOT_Y] = base[1];
    pose[o + SHOOT_Z] = base[2];
    pose[o + SHOOT_AZIMUTH] = azimuth;
    pose[o + SHOOT_SPLAY] = splay;
    o += SHOOT_STRIDE;
    for (const leaf of leaves) {
      pose[o + LEAF_BIRTH] = leaf.birth;
      pose[o + LEAF_FADE_START] = leaf.fadeStart;
      pose[o + LEAF_PREV_HEALTH] = leaf.prevHealth;
      pose[o + LEAF_HEALTH] = leaf.health;
      pose[o + LEAF_SCALE] = leaf.scale;
      pose[o + LEAF_AZIMUTH] = leaf.azimuth;
      pose[o + LEAF_SHEATH] = leaf.sheath_m;
      pose[o + LEAF_PHASE] = leaf.phase;
      pose[o + LEAF_VARIANT] = leaf.variant;
      pose[o + LEAF_ANGLE_OFFSET] = leaf.angle_offset;
      pose[o + LEAF_DROPPED] = leaf.dropped;
      o += LEAF_STRIDE;
    }
  }
}

/**
 * Brings the health and fading in `plant.pose` up to date; enough while the plant has the same leaves as when it was
 * built. A shoot's leaves wilt and end from the oldest on, so only those up to its oldest living one are read.
 * @param {import('./plant.mjs').Plant} plant
 */
export function refreshHealth({ shoots, pose }) {
  let o = 0;
  for (const { leaves } of shoots) {
    for (let k = 0; k < leaves.length; k++) {
      const leaf = leaves[k];
      const p = o + SHOOT_STRIDE + k * LEAF_STRIDE;
      pose[p + LEAF_FADE_START] = leaf.fadeStart;
      pose[p + LEAF_PREV_HEALTH] = leaf.prevHealth;
      pose[p + LEAF_HEALTH] = leaf.health;
      pose[p + LEAF_DROPPED] = leaf.dropped;
      if (isAlive(leaf)) break;
    }
    o += SHOOT_STRIDE + leaves.length * LEAF_STRIDE;
  }
}

/**
 * Mean health of a shoot, by the weights of its leaves. Without weight (all newborn, or all faded out) the plain mean
 * keeps the lean where the weighted one ends. Without leaves that count, the last of them died of shortage, at 0.
 */
const meanHealth = (weights, weighted, count, sum) => (weights > 0 ? weighted / weights : count > 0 ? sum / count : 0);

/** Reads the shoot whose leaves start at `first` into `moment`. */
function readMoment({ alpha, sheaths, fades }, plant, first, leafCount, elongationAge, fadeSeconds) {
  const { pose } = plant;
  // Ages run on the plant's clock of phyllochrons, fades in seconds.
  const clock = plant.clock - (1 - alpha) * plant.lastClock;
  const time = plant.time - (1 - alpha) * plant.lastDt;
  for (let k = 0, p = first; k < leafCount; k++, p += LEAF_STRIDE) {
    sheaths[k] = pose[p + LEAF_SHEATH] * smoothstep((clock - pose[p + LEAF_BIRTH]) / elongationAge);
    fades[k] = Math.min(1, Math.max(0, (time - pose[p + LEAF_FADE_START]) / fadeSeconds));
  }
}

/** Mean health of the shoot read into `moment`. */
function healthAt({ alpha, sheaths, fades }, plant, first, leafCount) {
  const { pose } = plant;
  const clock = plant.clock - (1 - alpha) * plant.lastClock;
  let weights = 0;
  let weighted = 0;
  let count = 0;
  let sum = 0;
  // The same of the leaves dropped in the step.
  let goingWeights = 0;
  let goingWeighted = 0;
  let going = 0;
  let goingSum = 0;
  for (let k = 0, p = first; k < leafCount; k++, p += LEAF_STRIDE) {
    const dropped = pose[p + LEAF_DROPPED];
    if (dropped === 2 || pose[p + LEAF_BIRTH] > clock + CLOCK_TOLERANCE) continue;
    const weight = (sheaths[k] / pose[p + LEAF_SHEATH]) * (1 - fades[k]);
    const health = pose[p + LEAF_PREV_HEALTH] + (pose[p + LEAF_HEALTH] - pose[p + LEAF_PREV_HEALTH]) * alpha;
    if (dropped === 0) {
      weights += weight;
      weighted += weight * health;
      count++;
      sum += health;
    } else {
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

/** Whether every leaf of the shoot is in full health over the whole step and none is dropped or fading. */
function isSound(pose, first, end) {
  for (let p = first; p < end; p += LEAF_STRIDE) {
    if (pose[p + LEAF_PREV_HEALTH] !== 1 || pose[p + LEAF_HEALTH] !== 1 || pose[p + LEAF_DROPPED] !== 0 ||
        pose[p + LEAF_FADE_START] !== Infinity) return false;
  }
  return true;
}

/** The older leaf that encloses leaf `k` of the shoot at `moment`, or -1. */
const encloserAt = ({ sheaths, fades }, k) => encloserOf(sheaths[k], sheaths, fades, k);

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
      if (above > most) {
        most = above;
        between = j;
      }
    }
  }
  return between;
}

/** Sine of a shoot's lean from upright at a mean health; the lean stops at horizontal. */
const outwardAt = (splay, lean, health) => Math.sin(Math.min(HALF_PI, splay + lean * (1 - health)));

/** The share a leaf has faded at `time`, not capped. */
const fadeAt = (fadeStart, time, fadeSeconds) =>
  (fadeStart === Infinity ? NOT_FADING : (time - fadeStart) / fadeSeconds);

/** Writes at `o` the sheath, birth and fade of the shoot's leaf `k`, or zeros for -1. */
function writeEncloser(out, o, { pose, clock, time }, first, k, fadeSeconds) {
  if (k < 0) {
    out[o] = 0;
    out[o + 1] = 0;
    out[o + 2] = 0;
    return;
  }
  const p = first + k * LEAF_STRIDE;
  out[o] = pose[p + LEAF_SHEATH];
  out[o + 1] = pose[p + LEAF_BIRTH] - clock;
  out[o + 2] = fadeAt(pose[p + LEAF_FADE_START], time, fadeSeconds);
}

/** Whether a leaf of the shoot read into the moments has another encloser after the step than before it. */
function changesEncloser(leafCount) {
  for (let k = 1; k < leafCount; k++) if (encloserAt(moments[BEFORE], k) !== encloserAt(moments[AFTER], k)) return true;
  return false;
}

/**
 * Writes the enclosing leaves of a shoot of sound, full-grown leaves, where the longest older sheath encloses all the
 * way.
 */
function encloseStill({ pose, clock }, first, leafCount, out, o) {
  let longest = first;
  for (let k = 0, p = first; k < leafCount; k++, p += LEAF_STRIDE, o += LEAF_FLOATS) {
    for (let i = o + ENCLOSERS; i < o + LEAF_FLOATS; i++) out[i] = 0;
    if (pose[longest + LEAF_SHEATH] <= pose[p + LEAF_SHEATH]) {
      longest = p;
      continue;
    }
    out[o + ENCLOSERS] = pose[longest + LEAF_SHEATH];
    out[o + ENCLOSERS + 1] = pose[longest + LEAF_BIRTH] - clock;
    out[o + ENCLOSERS + 2] = NOT_FADING;
  }
}

/** Writes the enclosing leaves of a sound shoot in which each leaf has the same one before and after the step. */
function encloseSteady(plant, first, leafCount, fadeSeconds, out, o) {
  for (let k = 0; k < leafCount; k++, o += LEAF_FLOATS) {
    for (let i = o + ENCLOSERS; i < o + LEAF_FLOATS; i++) out[i] = 0;
    writeEncloser(out, o + ENCLOSERS, plant, first, encloserAt(moments[AFTER], k), fadeSeconds);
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
 * Writes every leaf of the plant, shoot by shoot in birth order, over the last step. Births are relative to the plant's
 * clock after that step, so that they stay exact in float32 at any age; writePoseClock counts from the same moment. Of
 * the older leaves whose sheaths hold a blade up, a record has the one that does so the most before the step, the one
 * that does so after it and one that does so in between. A leaf the step built is born at its end and stays hidden
 * until then.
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
  const { pose, clock, time } = plant;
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
    const first = shoot + SHOOT_STRIDE;
    end = first + leafCount * LEAF_STRIDE;
    if (leafCount === 0) continue;
    const splay = pose[shoot + SHOOT_SPLAY];
    const sound = isSound(pose, first, end);
    let outwardBefore = outwardAt(splay, lean, 1);
    let outwardMidway = outwardBefore;
    let outwardAfter = outwardBefore;
    // Most shoots are sound and full grown, and nothing in them moves.
    if (sound && pose[end - LEAF_STRIDE + LEAF_BIRTH] <= grownBefore) {
      encloseStill(plant, first, leafCount, out, o);
    } else {
      reserveScratch(leafCount);
      readMoment(moments[BEFORE], plant, first, leafCount, elongationAge, fadeSeconds);
      readMoment(moments[AFTER], plant, first, leafCount, elongationAge, fadeSeconds);
      if (!sound || changesEncloser(leafCount)) {
        for (let m = BEFORE + 1; m < AFTER; m++) {
          readMoment(moments[m], plant, first, leafCount, elongationAge, fadeSeconds);
        }
        encloseMoving(plant, first, leafCount, fadeSeconds, out, o);
      } else {
        encloseSteady(plant, first, leafCount, fadeSeconds, out, o);
      }
    }
    if (!sound) {
      outwardBefore = outwardAt(splay, lean, healthAt(moments[BEFORE], plant, first, leafCount));
      outwardMidway = outwardAt(splay, lean, healthAt(moments[MIDWAY], plant, first, leafCount));
      outwardAfter = outwardAt(splay, lean, healthAt(moments[AFTER], plant, first, leafCount));
    }
    for (let p = first; p < end; p += LEAF_STRIDE, o += LEAF_FLOATS) {
      const scale = pose[p + LEAF_SCALE];
      out[o] = pose[shoot + SHOOT_X];
      out[o + 1] = pose[shoot + SHOOT_Y];
      out[o + 2] = pose[shoot + SHOOT_Z];
      out[o + 3] = scale;
      out[o + 4] = pose[p + LEAF_AZIMUTH];
      out[o + 5] = pose[p + LEAF_ANGLE_OFFSET];
      out[o + 6] = pose[p + LEAF_BIRTH] - clock;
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
  return last;
}

/**
 * Writes the three numbers that place all of a plant's records within the step they hold: its clock (P) and its fade
 * clock (shares of fade_s), both counted from the end of the step, and between them `alpha`.
 * @param {number} clockStep P, how far the step moved the plant's clock (`lastClock`)
 * @param {number} fadeStep how much a leaf fades in that step (`lastDt` over fade_s)
 * @param {number} alpha in [0, 1], from the state before the step (0) to the state after it (1)
 * @param {Float32Array} out
 * @param {number} o
 */
export function writePoseClock(clockStep, fadeStep, alpha, out, o) {
  if (!(alpha >= 0 && alpha <= 1)) throw new Error(`writePoseClock: alpha is ${alpha}; give a number from 0 to 1`);
  out[o] = (alpha - 1) * clockStep;
  out[o + 1] = alpha;
  out[o + 2] = (alpha - 1) * fadeStep;
}
