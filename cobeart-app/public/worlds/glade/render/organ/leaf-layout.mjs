// Layout of the organ renderer's per-leaf and per-plant data; leaf-shader.mjs reads them as four vec4s and two
// texels. Pure module: no DOM, no WebGL.

/**
 * Floats per leaf record, four vec4s:
 * - slots 0 to 3: base x, y, z (clump m), scale;
 * - slots 4 to 7: shoot axis x, y (z >= 0 follows), azimuth (rad), age (P);
 * - slots 8 to 11: health, fade, enclosed length (clump m, not capped), wind phase;
 * - slots 12 to 15: plant index, texture variant, angle offset (rad), sheath offset (clump m).
 */
export const LEAF_FLOATS = 16;

/**
 * How far above its plant's base the leaf of the record at `o` can reach, in clump m: the base height, then the sheath
 * (at most its offset plus the reference's), the enclosed length and the blade.
 * @param {Float32Array} records leaf records
 * @param {number} o offset of the record in `records`
 * @param {number} reach m, the reference leaf's sheath plus blade
 * @returns {number}
 */
export const leafTop = (records, o, reach) =>
  records[o + 2] + records[o + 15] + records[o + 3] * reach + records[o + 10];

/**
 * Floats per plant in the plant table, two RGBA32F texels: x, y (arena mm), rotation (rad), mm per model metre, then
 * lean x, lean y (arena axes, rad), wind x, wind y (arena axes, m/s).
 */
export const PLANT_FLOATS = 8;
export const PLANT_TEXELS = 2;

/**
 * Writes the PLANT_FLOATS of plant `i`.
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

/** The record field behind each leaf slot, for errors. */
const LEAF_SLOT_FIELDS = Object.freeze([
  'base[0]', 'base[1]', 'base[2]', 'scale', 'axis[0]', 'axis[1]', 'azimuth_rad', 'age', 'health', 'fade',
  'enclosed_m', 'phase', 'plant', 'variant', 'angle_offset_rad', 'sheath_offset_m',
]);

/**
 * The upper bounds of a leaf record's indices, the same for every record of an upload.
 * @typedef {object} LeafLimits
 * @property {number} plantCount plants in the table
 * @property {number} variantCount texture variants
 */

/**
 * Writes leaf record `index` of `out`. Throws if a value to be stored is undefined or not finite; values are tested
 * as given, not as rounded to float32. A `null` among the record's numbers is not detected and is written as 0.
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
    throw new Error(`leaf record ${index}: shoot axis z is ${axis[2]}; the record stores x and y only, so the axis ` +
      'must not point downward');
  }
  // Each value is added up as it is written, so the success path needs one finite test and reads no slot back.
  const sum = (out[o] = base[0]) +
    (out[o + 1] = base[1]) +
    (out[o + 2] = base[2]) +
    (out[o + 3] = leaf.scale) +
    (out[o + 4] = axis[0]) +
    (out[o + 5] = axis[1]) +
    (out[o + 6] = leaf.azimuth_rad) +
    (out[o + 7] = leaf.age) +
    (out[o + 8] = leaf.health) +
    (out[o + 9] = leaf.fade) +
    (out[o + 10] = leaf.enclosed_m) +
    (out[o + 11] = leaf.phase) +
    (out[o + 12] = plant) +
    (out[o + 13] = variant) +
    (out[o + 14] = leaf.angle_offset_rad) +
    (out[o + 15] = leaf.sheath_offset_m);
  if (!Number.isFinite(sum)) {
    const slot = LEAF_SLOT_FIELDS.findIndex((_, k) => !Number.isFinite(out[o + k]));
    throw new Error(`leaf record ${index}: ${LEAF_SLOT_FIELDS[slot] ?? 'a field'} is missing or not a finite number; ` +
      'fix the record before uploading it');
  }
}

/**
 * The plant table: plant i starts at float i * PLANT_FLOATS of `data`, which is at texel
 * (PLANT_TEXELS * (i % plantsPerRow), floor(i / plantsPerRow)) of a `width` x `rows` RGBA32F texture.
 * @typedef {object} PlantTable
 * @property {number} count plants
 * @property {number} plantsPerRow
 * @property {number} width texels
 * @property {number} rows
 * @property {Float32Array} data width * rows RGBA texels
 */

/**
 * An empty (zeroed) plant table for `count` plants under the texture size limit.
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
  return { count, plantsPerRow, width, rows, data: new Float32Array(width * rows * 4) };
}
