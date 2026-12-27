// Consumer side of the single-flower bake (../../dev/organ/bake_stock_flower.py): its checks and the parameters the
// flower shader needs. Pure module: no DOM, no WebGL.

import { CALYX_DEPTH, UNFOLDS } from './part-layout.mjs';

/** @typedef {import('../vat.mjs').Vat} Vat */

export const FLOWER_SPECIES_VERSION = 1;

/** Every block the renderer reads: [domain, timing, components, storage]. */
export const FLOWER_BLOCKS = Object.freeze({
  position: ['vertex', 'stage', 3, 'f16'],
  normal: ['vertex', 'stage', 3, 'oct16'],
  part: ['vertex', 'static', 1, 'u32'],
  uv: ['vertex', 'static', 2, 'f32'],
});

/** The stage time of a wilted flower. */
const WILTED_TIME = 2;
const TIME_TOLERANCE = 1e-9;
const REBAKE = 'regenerate assets/organs with dev/organ/bake_stock_flower.py';

/**
 * @typedef {object} FlowerParams
 * @property {number} openingStages index of the stage of the open flower: stage k shows it k / openingStages of its
 *   opening age after birth. The wilted stage follows
 */

/**
 * Throws an Error naming the field unless `vat` is the flower bake `species` of version 1 with every block and the
 * stages the shader looks up.
 * @param {Vat} vat
 * @param {string} species species name of the bake, such as 'stock_flower'
 */
export function checkFlowerVat(vat, species) {
  if (vat.species !== species || vat.speciesVersion !== FLOWER_SPECIES_VERSION) {
    throw new Error(`flower bake: species is ${JSON.stringify(vat.species)} version ${vat.speciesVersion}, expected ` +
      `'${species}' version ${FLOWER_SPECIES_VERSION}; ${REBAKE}`);
  }
  if (vat.frame?.up !== '+Z' || vat.frame?.unit !== 'flower radius') {
    throw new Error(`flower bake: frame is ${JSON.stringify(vat.frame)}, expected {up: '+Z', unit: 'flower radius'}; ` +
      REBAKE);
  }
  for (const [name, wanted] of Object.entries(FLOWER_BLOCKS)) {
    const block = vat.blocks.get(name);
    if (!block) throw new Error(`flower bake: block '${name}' is missing; ${REBAKE}`);
    const got = [block.domain, block.timing, block.components, block.storage];
    if (got.some((value, k) => value !== wanted[k])) {
      throw new Error(`flower bake: block '${name}' is ${got.join(' ')} (domain timing components storage), expected ` +
        `${wanted.join(' ')}; ${REBAKE}`);
    }
  }
  const { openingStages } = flowerParams(vat);
  const { stageTimes } = vat;
  const isLookedUp = stageTimes.length === openingStages + 2 && stageTimes[openingStages + 1] === WILTED_TIME &&
    stageTimes.slice(0, -1).every((time, k) => Math.abs(time - k / openingStages) < TIME_TOLERANCE);
  if (!isLookedUp) {
    throw new Error(`flower bake: stage_times are ${stageTimes}, expected k / ${openingStages} for k = 0 to ` +
      `${openingStages} and then ${WILTED_TIME} (wilted); ${REBAKE}`);
  }
}

/**
 * @param {Vat} vat a flower bake
 * @returns {FlowerParams}
 */
export function flowerParams(vat) {
  const { opening_stages: openingStages, unfolds, stalk_z: stalkZ } =
    /** @type {Record<string, any>} */ (vat.speciesParams);
  if (!Number.isInteger(openingStages) || openingStages < 1) {
    throw new Error(`flower bake: species_params.opening_stages is ${openingStages}, expected a whole number above ` +
      `0; ${REBAKE}`);
  }
  if (stalkZ !== -CALYX_DEPTH || unfolds !== UNFOLDS) {
    throw new Error(`flower bake: species_params.stalk_z is ${stalkZ} and unfolds ${unfolds}, but render/organ/` +
      `part-layout.mjs has CALYX_DEPTH ${CALYX_DEPTH} and UNFOLDS ${UNFOLDS}; make them agree`);
  }
  return { openingStages };
}
