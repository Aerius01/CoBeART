// The renderer's leaf records from a plant (GE3, GE23, GE27, GE38), between the state before the last step and the
// state after it. Allocates nothing per leaf. The 16 floats are the layout of render/organ/leaf-layout.mjs.
// Posing runs every frame and a step about six times a second, and reading the leaf objects of thousands of plants
// costs far more than the arithmetic, so poseLeaves reads the packed copy `plant.pose` of this module.

import { smoothstep } from './blade.mjs';
import { isAlive } from './string.mjs';

/** Floats per leaf record. */
const LEAF_FLOATS = 16;
const HALF_PI = Math.PI / 2;
/** Phyllochrons by which the posed clock may fall short of a birth it reaches. */
const CLOCK_TOLERANCE = 1e-9;

// plant.pose holds, shoot by shoot, these numbers of the shoot and then those of each of its leaves in birth order.
const SHOOT_LEAVES = 0;
const SHOOT_X = 1;
const SHOOT_Y = 2;
const SHOOT_Z = 3;
/** Cosine and sine of the shoot's azimuth, which never changes. */
const SHOOT_COS = 4;
const SHOOT_SIN = 5;
const SHOOT_SPLAY = 6;
/** x and y of the shoot axis at full health. */
const SHOOT_AXIS_X = 7;
const SHOOT_AXIS_Y = 8;
/** 1 if every leaf is in full health before and after the last step and none is dropped or fading, else 0. */
const SHOOT_SOUND = 9;
const SHOOT_STRIDE = 10;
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
/** The leaf's enclosed length once the leaves of its shoot are fully extended, if the shoot is sound. */
const LEAF_ENCLOSED = 11;
const LEAF_STRIDE = 12;

// Per-shoot scratch in birth order, grown when a shoot outgrows it.
let sheaths = new Float64Array(64);
let fades = new Float64Array(64);
let extensions = new Float64Array(64);

function reserveScratch(count) {
  if (count <= sheaths.length) return;
  const size = 2 * count;
  sheaths = new Float64Array(size);
  fades = new Float64Array(size);
  extensions = new Float64Array(size);
}

/**
 * Height along the shoot axis at which a blade leaves the enclosing sheaths: `own`, raised toward each older leaf's
 * sheath length by 1 - fade.
 * @param {number} own the leaf's sheath length
 * @param {ArrayLike<number>} olderSheaths sheath lengths of the older leaves of the shoot
 * @param {ArrayLike<number>} olderFades their fades
 * @param {number} count entries of the two arrays that are older leaves
 * @returns {number}
 */
export function emergenceHeight(own, olderSheaths, olderFades, count) {
  let height = own;
  for (let k = 0; k < count; k++) {
    if (olderFades[k] < 1) height = Math.max(height, own + (olderSheaths[k] - own) * (1 - olderFades[k]));
  }
  return height;
}

/** Whether a leaf is in full health before and after the last step and neither dropped nor fading. */
const isSound = (leaf) =>
  leaf.dropped === 0 && leaf.fadeStart === Infinity && leaf.health === 1 && leaf.prevHealth === 1;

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
    pose[o + SHOOT_COS] = Math.cos(azimuth);
    pose[o + SHOOT_SIN] = Math.sin(azimuth);
    pose[o + SHOOT_SPLAY] = splay;
    const outward = Math.sin(Math.min(HALF_PI, splay));
    pose[o + SHOOT_AXIS_X] = outward * pose[o + SHOOT_COS];
    pose[o + SHOOT_AXIS_Y] = outward * pose[o + SHOOT_SIN];
    pose[o + SHOOT_SOUND] = leaves.every(isSound) ? 1 : 0;
    o += SHOOT_STRIDE;
    let longest = 0;
    for (const leaf of leaves) {
      longest = Math.max(longest, leaf.sheath_m);
      pose[o + LEAF_ENCLOSED] = longest - leaf.sheath_m;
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
      if (!isSound(leaf)) pose[o + SHOOT_SOUND] = 0;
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

/**
 * Writes every leaf of the plant that is born at the posed moment, shoot by shoot in birth order.
 * @param {import('./plant.mjs').Plant} plant
 * @param {import('./species.mjs').Species} species
 * @param {number} alpha in [0, 1], from the state before the last step (0) to the state after it (1)
 * @param {number} plantIndex index into the plant table
 * @param {Float32Array} out
 * @param {number} index first record to write
 * @returns {number} the record after the last one written
 */
export function poseLeaves(plant, species, alpha, plantIndex, out, index) {
  if (!(alpha >= 0 && alpha <= 1)) throw new Error(`poseLeaves: alpha is ${alpha}; give a number from 0 to 1`);
  const { fade_s: fadeSeconds, reference } = species.organs.leaf;
  const lean = (species.shoot_lean_deg * Math.PI) / 180;
  // Ages run on the plant's clock of phyllochrons, fades in seconds.
  const clock = plant.clock - (1 - alpha) * plant.lastClock;
  const time = plant.time - (1 - alpha) * plant.lastDt;
  const { pose } = plant;
  let next = index;
  for (let shoot = 0, end = 0; shoot < pose.length; shoot = end) {
    const leafCount = pose[shoot + SHOOT_LEAVES];
    const first = shoot + SHOOT_STRIDE;
    end = first + leafCount * LEAF_STRIDE;
    // In a shoot at rest, sound and with its youngest leaf fully extended, only the ages move. Most shoots are, so
    // their records are written straight from the snapshot. A new record field must be written here and below. If
    // `out` is too small, the general path throws.
    if (pose[shoot + SHOOT_SOUND] === 1 && leafCount > 0 &&
        clock - pose[end - LEAF_STRIDE + LEAF_BIRTH] >= reference.elongation_age &&
        (next + leafCount) * LEAF_FLOATS <= out.length) {
      for (let p = first; p < end; p += LEAF_STRIDE, next++) {
        const o = next * LEAF_FLOATS;
        const scale = pose[p + LEAF_SCALE];
        out[o] = pose[shoot + SHOOT_X];
        out[o + 1] = pose[shoot + SHOOT_Y];
        out[o + 2] = pose[shoot + SHOOT_Z];
        out[o + 3] = scale;
        out[o + 4] = pose[shoot + SHOOT_AXIS_X];
        out[o + 5] = pose[shoot + SHOOT_AXIS_Y];
        out[o + 6] = pose[p + LEAF_AZIMUTH];
        out[o + 7] = clock - pose[p + LEAF_BIRTH];
        out[o + 8] = 1;
        out[o + 9] = 0;
        out[o + 10] = pose[p + LEAF_ENCLOSED];
        out[o + 11] = pose[p + LEAF_PHASE];
        out[o + 12] = plantIndex;
        out[o + 13] = pose[p + LEAF_VARIANT];
        out[o + 14] = pose[p + LEAF_ANGLE_OFFSET];
        out[o + 15] = pose[p + LEAF_SHEATH] - scale * reference.sheath_m;
      }
      continue;
    }
    reserveScratch(leafCount);
    let count = 0;
    let weights = 0;
    let weighted = 0;
    let leaning = 0;
    let healthSum = 0;
    // The same of the leaves dropped in the last step.
    let goingWeights = 0;
    let goingWeighted = 0;
    let going = 0;
    let goingHealth = 0;
    // Leaves are in birth order, so the born ones come first.
    for (let p = first; p < end && pose[p + LEAF_BIRTH] <= clock + CLOCK_TOLERANCE; p += LEAF_STRIDE, count++) {
      const age = Math.max(0, clock - pose[p + LEAF_BIRTH]);
      const extension = smoothstep(age / reference.elongation_age);
      const fade = Math.min(1, Math.max(0, (time - pose[p + LEAF_FADE_START]) / fadeSeconds));
      const health = pose[p + LEAF_PREV_HEALTH] + (pose[p + LEAF_HEALTH] - pose[p + LEAF_PREV_HEALTH]) * alpha;
      // Past the end of a too small `out` these writes do nothing, and the check below throws.
      const o = (next + count) * LEAF_FLOATS;
      out[o + 7] = age;
      out[o + 8] = health;
      out[o + 9] = fade;
      extensions[count] = extension;
      fades[count] = fade;
      sheaths[count] = pose[p + LEAF_SHEATH] * extension;
      const weight = extension * (1 - fade);
      const dropped = pose[p + LEAF_DROPPED];
      if (dropped === 0) {
        weights += weight;
        weighted += weight * health;
        leaning++;
        healthSum += health;
      } else if (dropped === 1) {
        goingWeights += weight;
        goingWeighted += weight * health;
        going++;
        goingHealth += health;
      }
    }
    if (count === 0) continue;
    let health = meanHealth(weights, weighted, leaning, healthSum);
    if (going > 0) {
      // Dropped leaves leave the lean evenly over the step that drops them, so that the shoot does not jump (GM21).
      const before = meanHealth(weights + goingWeights, weighted + goingWeighted, leaning + going,
        healthSum + goingHealth);
      health = before + (health - before) * alpha;
    }
    let axisX = pose[shoot + SHOOT_AXIS_X];
    let axisY = pose[shoot + SHOOT_AXIS_Y];
    if (health !== 1) {
      const outward = Math.sin(Math.min(HALF_PI, pose[shoot + SHOOT_SPLAY] + lean * (1 - health)));
      axisX = outward * pose[shoot + SHOOT_COS];
      axisY = outward * pose[shoot + SHOOT_SIN];
    }
    if ((next + count) * LEAF_FLOATS > out.length) {
      throw new Error(`poseLeaves: record ${next + count - 1} does not fit ${out.length} floats; allocate ` +
        `${LEAF_FLOATS} per leaf, leafCount(plant) per plant`);
    }
    for (let k = 0; k < count; k++) {
      const p = first + k * LEAF_STRIDE;
      const own = sheaths[k];
      const o = next * LEAF_FLOATS;
      out[o] = pose[shoot + SHOOT_X];
      out[o + 1] = pose[shoot + SHOOT_Y];
      out[o + 2] = pose[shoot + SHOOT_Z];
      out[o + 3] = pose[p + LEAF_SCALE];
      out[o + 4] = axisX;
      out[o + 5] = axisY;
      out[o + 6] = pose[p + LEAF_AZIMUTH];
      out[o + 10] = emergenceHeight(own, sheaths, fades, k) - own;
      out[o + 11] = pose[p + LEAF_PHASE];
      out[o + 12] = plantIndex;
      out[o + 13] = pose[p + LEAF_VARIANT];
      out[o + 14] = pose[p + LEAF_ANGLE_OFFSET];
      out[o + 15] = own - pose[p + LEAF_SCALE] * reference.sheath_m * extensions[k];
      next++;
    }
  }
  return next;
}
