// The renderer's leaf records from a plant (GE3, GE23, GE27, GE38), between the state before the last step and the
// state after it. Allocates nothing per leaf. The 16 floats are the layout of render/organ/leaf-layout.mjs.

/** Floats per leaf record. */
const LEAF_FLOATS = 16;
const HALF_PI = Math.PI / 2;
/** Phyllochrons by which the posed clock may fall short of a birth it reaches. */
const CLOCK_TOLERANCE = 1e-9;

// Per-shoot scratch in birth order, grown when a shoot outgrows it.
let sheaths = new Float64Array(64);
let fades = new Float64Array(64);
let healths = new Float64Array(64);
let ages = new Float64Array(64);
let extensions = new Float64Array(64);

const smoothstep = (x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

function reserveScratch(count) {
  if (count <= sheaths.length) return;
  const size = 2 * count;
  sheaths = new Float64Array(size);
  fades = new Float64Array(size);
  healths = new Float64Array(size);
  ages = new Float64Array(size);
  extensions = new Float64Array(size);
}

/**
 * Height along the shoot axis at which a blade leaves the enclosing sheaths: `own`, raised toward each older leaf's
 * sheath length by 1 - fade (emergence_heights of dev/plant/grass_geometry.py).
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
  let next = index;
  const { shoots } = plant;
  for (let s = 0; s < shoots.length; s++) {
    const { symbol: shoot, leaves } = shoots[s];
    reserveScratch(leaves.length);
    let count = 0;
    let weights = 0;
    let weighted = 0;
    let healthSum = 0;
    // Leaves are in birth order, so the born ones come first.
    for (; count < leaves.length && leaves[count].birth <= clock + CLOCK_TOLERANCE; count++) {
      const leaf = leaves[count];
      const age = Math.max(0, clock - leaf.birth);
      const extension = smoothstep(age / reference.elongation_age);
      const fade = leaf.death === null ? 0 : Math.min(1, Math.max(0, (time - leaf.death) / fadeSeconds));
      const health = leaf.prevHealth + (leaf.health - leaf.prevHealth) * alpha;
      ages[count] = age;
      extensions[count] = extension;
      fades[count] = fade;
      healths[count] = health;
      sheaths[count] = leaf.sheath_m * extension;
      const weight = extension * (1 - fade);
      weights += weight;
      weighted += weight * health;
      healthSum += health;
    }
    if (count === 0) continue;
    // Without weight (all newborn, or all faded out) the plain mean keeps the lean where the weighted one ends.
    const health = weights > 0 ? weighted / weights : healthSum / count;
    const splay = Math.min(HALF_PI, shoot.splay + lean * (1 - health));
    const outward = Math.sin(splay);
    const axisX = outward * Math.cos(shoot.azimuth);
    const axisY = outward * Math.sin(shoot.azimuth);
    if ((next + count) * LEAF_FLOATS > out.length) {
      throw new Error(`poseLeaves: record ${next + count - 1} does not fit ${out.length} floats; allocate ` +
        `${LEAF_FLOATS} per leaf, leafCount(plant) per plant`);
    }
    for (let k = 0; k < count; k++) {
      const leaf = leaves[k];
      const own = sheaths[k];
      const o = next * LEAF_FLOATS;
      out[o] = shoot.base[0];
      out[o + 1] = shoot.base[1];
      out[o + 2] = shoot.base[2];
      out[o + 3] = leaf.scale;
      out[o + 4] = axisX;
      out[o + 5] = axisY;
      out[o + 6] = leaf.azimuth;
      out[o + 7] = ages[k];
      out[o + 8] = healths[k];
      out[o + 9] = fades[k];
      out[o + 10] = emergenceHeight(own, sheaths, fades, k) - own;
      out[o + 11] = leaf.phase;
      out[o + 12] = plantIndex;
      out[o + 13] = leaf.variant;
      out[o + 14] = leaf.angle_offset;
      out[o + 15] = own - leaf.scale * reference.sheath_m * extensions[k];
      next++;
    }
  }
  return next;
}
