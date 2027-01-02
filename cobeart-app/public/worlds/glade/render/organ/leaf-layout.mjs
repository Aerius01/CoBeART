// Layout of the organ renderer's per-leaf and per-plant data; leaf-shader.mjs reads them as seven vec4s and three
// texels. Pure module: no DOM, no WebGL.
import { ELONGATION_AGE, SHEATH_M, smoothstep } from '../../engine/blade.mjs';
import { LEAF_FLOATS } from '../../engine/pose.mjs';

/**
 * Floats per leaf record, seven vec4s. A record holds what the leaf goes through in the last step of its plant; how far
 * the plant has come stands in its row of the plant table. Births (P) and fades are those at the zero
 * of the plant's clocks there; a fade below 0 has not begun.
 * - slots 0 to 3: base x, y, z (clump m), scale;
 * - slots 4 to 7: azimuth (rad), angle offset (rad), birth, sheath offset once fully extended (clump m);
 * - slots 8 to 11: azimuth of the shoot (rad) and the sine of its angle from upright, at most a right one, before the
 *   step, midway and after it;
 * - slots 12 to 15: health before, health after, fade, wind phase;
 * - slots 16 to 19: full sheath length (clump m, 0 for none), birth and fade of an older leaf whose sheath holds the
 *   blade up, then the plant's row in the table;
 * - slots 20 to 23: the same of a second such leaf, then the texture variant;
 * - slots 24 to 27: the same of a third one, then nothing. The one that holds the blade up the furthest counts.
 */
export { LEAF_FLOATS };

/** The slots of a leaf record that hold births: its own and those of the three leaves that hold the blade up. */
export const LEAF_BIRTHS = /** @type {const} */ ([6, 17, 21, 25]);

/**
 * Leaf records drawn in one call, the part of a PartGroup (part-layout.mjs) that every species has.
 * @typedef {object} LeafGroup
 * @property {Float32Array} records at least `leafCount` records
 * @property {number} leafCount
 * @property {number} version another number whenever `records` or `leafCount` changed, by which the renderer knows
 *   what to upload
 */

/**
 * How far above its plant's base the leaf of the record at `o` can reach at any moment, in clump m: the base height,
 * the longest of its own full sheath and those that hold it up, and the blade.
 * @param {Float32Array} records leaf records
 * @param {number} o offset of the record in `records`
 * @param {{ sheath_m: number, blade_m: number }} reference the reference leaf's full lengths
 * @returns {number}
 */
export const leafTop = (records, o, { sheath_m: sheath, blade_m: blade }) =>
  records[o + 2] + Math.max(records[o + 3] * sheath + records[o + 7], records[o + 16], records[o + 20],
    records[o + 24]) +
  records[o + 3] * blade;

/**
 * Floats per plant in the plant table, three RGBA32F texels: x, y (arena mm), rotation (rad), mm per model metre; lean
 * x, lean y (arena axes, rad), wind x, wind y (arena axes, m/s); then the three numbers of engine/pose.mjs
 * writePoseClock or growth/drawing.mjs writePoseClock: clock (P), alpha, fade clock; and its tint
 * (PLANT_TINT of part-layout.mjs).
 */
export const PLANT_FLOATS = 12;
export const PLANT_TEXELS = 3;
/** Where the pose clock starts in a plant's floats. */
export const PLANT_CLOCK = 8;

/**
 * Writes the floats of plant `i` before its pose clock.
 * @param {Float32Array} out
 * @param {number} o offset of the plant in `out`
 * @param {Pick<import('../wind.mjs').PlantField,
 *   'x' | 'y' | 'rotation' | 'scale' | 'leanX' | 'leanY' | 'windX' | 'windY'>} field
 * @param {number} i plant index in `field`
 * @param {number} mmPerModelMetre size of a plant at scale 1
 */
export function writePlacement(out, o, field, i, mmPerModelMetre) {
  out[o] = field.x[i];
  out[o + 1] = field.y[i];
  out[o + 2] = field.rotation[i];
  out[o + 3] = mmPerModelMetre * field.scale[i];
  out[o + 4] = field.leanX[i];
  out[o + 5] = field.leanY[i];
  out[o + 6] = field.windX[i];
  out[o + 7] = field.windY[i];
}

/** Widest plant table row in texels, so that rows stay short of any MAX_TEXTURE_SIZE in use. */
const MAX_ROW_TEXELS = 2048;

/**
 * A living leaf, the fields of dev/organ/clump.json.
 * @typedef {object} LeafRecord
 * @property {ArrayLike<number>} base shoot base, clump m
 * @property {ArrayLike<number>} axis unit shoot axis, z >= 0
 * @property {number} azimuth_rad
 * @property {number} angle_offset_rad
 * @property {number} scale
 * @property {number} sheath_offset_m
 * @property {number} age P
 * @property {number} enclosed_m
 * @property {number} health
 * @property {number} fade
 * @property {number} phase
 */

/**
 * The upper bounds of a leaf record's indices, the same for every record of an upload.
 * @typedef {object} LeafLimits
 * @property {number} plantCount plants in the table
 * @property {number} variantCount texture variants
 */

/** The numbers a leaf record is made of, for errors. */
const LEAF_NUMBERS = /** @type {const} */ ([
  'scale', 'azimuth_rad', 'angle_offset_rad', 'age', 'health', 'fade', 'enclosed_m', 'phase', 'sheath_offset_m',
]);

/** Throws, naming the field, unless every number of the leaf is finite. */
function checkNumbers(index, leaf) {
  const fail = (/** @type {string} */ field) => {
    throw new Error(`leaf record ${index}: ${field} is missing or not a finite number; fix the record before ` +
      'uploading it');
  };
  for (const name of LEAF_NUMBERS) if (!Number.isFinite(leaf[name])) fail(name);
  for (const name of /** @type {const} */ (['base', 'axis'])) {
    for (let k = 0; k < 3; k++) if (!Number.isFinite(leaf[name][k])) fail(`${name}[${k}]`);
  }
  if (!(leaf.age > 0)) {
    throw new Error(`leaf record ${index}: age is ${leaf.age}; a leaf shows from its birth on, so give one above 0`);
  }
}

/**
 * Writes leaf record `index` of `out` for a leaf that does not change, in a plant whose clocks stand at 0. Throws if a
 * number of the leaf is missing or not finite.
 * @param {Float32Array} out
 * @param {number} index
 * @param {LeafRecord} leaf
 * @param {number} plant index into the plant table
 * @param {number} variant texture variant
 * @param {LeafLimits} limits
 */
export function writeLeaf(out, index, leaf, plant, variant, limits) {
  const { plantCount, variantCount } = limits;
  const o = index * LEAF_FLOATS;
  if (!(index >= 0 && o + LEAF_FLOATS <= out.length)) {
    throw new Error(`leaf record ${index} does not fit ${out.length} floats; allocate ${LEAF_FLOATS} per leaf`);
  }
  if (!Number.isInteger(plant) || plant < 0 || plant >= plantCount) {
    throw new Error(`leaf record ${index}: plant index ${plant} is outside 0..${plantCount - 1}; write the plant ` +
      'table first and pass an index inside it');
  }
  if (!Number.isInteger(variant) || variant < 0 || variant >= variantCount) {
    throw new Error(`leaf record ${index}: texture variant ${variant} is outside 0..${variantCount - 1}; pick one ` +
      'listed in variants.json');
  }
  const { base, axis } = leaf;
  if (!base || !axis) throw new Error(`leaf record ${index}: ${base ? 'axis' : 'base'} is missing`);
  if (!(axis[2] >= 0)) {
    throw new Error(`leaf record ${index}: shoot axis z is ${axis[2]}; the record stores the sine of its angle ` +
      'only, so the axis must not point downward');
  }
  checkNumbers(index, leaf);
  const extension = smoothstep(leaf.age / ELONGATION_AGE);
  const own = leaf.scale * SHEATH_M * extension + leaf.sheath_offset_m;
  out.set(base, o);
  out[o + 3] = leaf.scale;
  out[o + 4] = leaf.azimuth_rad;
  out[o + 5] = leaf.angle_offset_rad;
  out[o + 6] = -leaf.age;
  out[o + 7] = leaf.sheath_offset_m / extension;
  out[o + 8] = Math.atan2(axis[1], axis[0]);
  out[o + 9] = out[o + 10] = out[o + 11] = Math.hypot(axis[0], axis[1]);
  out[o + 12] = out[o + 13] = leaf.health;
  out[o + 14] = leaf.fade;
  out[o + 15] = leaf.phase;
  // A fully extended sheath that ends where the enclosing ones do.
  out[o + 16] = leaf.enclosed_m > 0 ? own + leaf.enclosed_m : 0;
  out[o + 17] = -ELONGATION_AGE;
  out[o + 18] = 0;
  out[o + 19] = plant;
  out.fill(0, o + 20, o + LEAF_FLOATS);
  out[o + 23] = variant;
}

/**
 * The plant table: plant i starts at float i * PLANT_FLOATS of `data`, which is at texel
 * (PLANT_TEXELS * (i % plantsPerRow), floor(i / plantsPerRow)) of a `width` x `rows` RGBA32F texture.
 * @typedef {object} PlantTable
 * @property {number} count plants it has room for
 * @property {number} used plants 0 to used - 1 are drawn: the renderer uploads no texture row after theirs
 * @property {number} plantsPerRow
 * @property {number} width texels
 * @property {number} rows
 * @property {Float32Array} data width * rows RGBA texels
 */

/**
 * A zeroed plant table for `count` plants, all of them drawn, under the texture size limit.
 * @param {number} count
 * @param {number} maxSize MAX_TEXTURE_SIZE
 * @returns {PlantTable}
 */
export function createPlantTable(count, maxSize) {
  if (!Number.isInteger(count) || count < 1) throw new Error(`plant table: count must be a positive integer, got ${count}`);
  const plantsPerRow = Math.min(count, Math.floor(Math.min(maxSize, MAX_ROW_TEXELS) / PLANT_TEXELS));
  const rows = Math.ceil(count / plantsPerRow);
  if (!(plantsPerRow >= 1) || rows > maxSize) {
    throw new Error(`plant table: ${count} plants do not fit a texture of MAX_TEXTURE_SIZE ${maxSize}; draw fewer plants`);
  }
  const width = plantsPerRow * PLANT_TEXELS;
  return { count, used: count, plantsPerRow, width, rows, data: new Float32Array(width * rows * 4) };
}
