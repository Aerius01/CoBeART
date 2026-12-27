// Loads the single-flower bake and the petal's masks of assets/organs/. Browser only; the checks are in
// flower-bake.mjs.

import { readBake, readImage } from './asset-files.mjs';
import { checkFlowerVat } from './flower-bake.mjs';

/**
 * @typedef {object} FlowerAssets
 * @property {import('../vat.mjs').Vat} vat
 * @property {ImageBitmap} petal masks, not colours: R pigment, G white streaks, B yellow throat, A outline
 *   (dev/organ/stock_textures.py)
 */

/**
 * @param {URL} base the assets/organs/ folder, with a trailing slash
 * @param {string} name the bake's species and the name of its files: `<name>.vat.glb` and `<name>/petal.png`
 * @returns {Promise<FlowerAssets>}
 */
export async function loadFlowerAssets(base, name) {
  const [vat, petal] = await Promise.all([
    readBake(new URL(`${name}.vat.glb`, base), (read) => checkFlowerVat(read, name)),
    readImage(new URL(`${name}/petal.png`, base)),
  ]);
  return { vat, petal };
}
