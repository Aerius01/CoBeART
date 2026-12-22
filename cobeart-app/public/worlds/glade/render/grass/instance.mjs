// Layout of one grass instance, the only place that knows its slots; shader.mjs reads them as three vec4s. Pure module:
// no DOM, no WebGL.
import { stagePair } from './vat-textures.mjs';

/**
 * Floats per instance, three vec4s:
 * - place (slots 0 to 3): x mm, y mm, rotation rad, mm per model metre;
 * - motion (slots 4 to 7): lean x, lean y (arena axes, rad), wind x, wind y (arena axes, m/s);
 * - growth (slots 8 to 11): t, v, i0, w: the model time t in P (the shader clamps it to >= 0), the vitality v, and
 *   `{i0, w} = stagePair(vat.stageTimes, t)` (vat-textures.mjs); the shader blends stage i0 with stage
 *   min(i0 + 1, last) by w.
 */
export const GRASS_INSTANCE_FLOATS = 12;

/**
 * Writes the place and motion slots of plant `i`.
 * @param {Float32Array} out
 * @param {number} o offset of the instance in `out`
 * @param {Pick<import('./wind.mjs').PlantField,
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

/**
 * Writes the growth slots.
 * @param {Float32Array} out
 * @param {number} o offset of the instance in `out`
 * @param {ArrayLike<number>} stageTimes the bake's stage times
 * @param {number} t model time in P
 * @param {number} v vitality
 */
export function writeGrowth(out, o, stageTimes, t, v) {
  const pair = stagePair(stageTimes, t);
  out[o + 8] = t;
  out[o + 9] = v;
  out[o + 10] = pair.i0;
  out[o + 11] = pair.w;
}
