// Loads the single-leaf bake and the leaf textures of assets/organs/. Browser only; the checks are in
// leaf-bake.mjs.

import { loadVat } from '../vat.mjs';
import { checkImageSize, checkLeafVat, checkManifest, imageNames, leafParams } from './leaf-bake.mjs';

/** @typedef {import('../vat.mjs').Vat} Vat */

const REGENERATE = 'restore it from git or regenerate with the scripts of dev/organ/';

/**
 * @typedef {object} LeafTextures
 * @property {[number, number]} size
 * @property {string[]} variants
 * @property {string[]} stages the images per variant, from health 1 to 0
 * @property {ImageBitmap[]} images in the order of leaf-bake.mjs imageNames
 */

/**
 * @typedef {object} LeafAssets
 * @property {Vat} vat
 * @property {LeafTextures} textures
 */

/** @param {URL} url @returns {Promise<Response>} */
async function get(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`leaf assets: GET ${url.href} returned ${response.status}; ${REGENERATE}`);
  return response;
}

/** @param {URL} url @param {string} species @returns {Promise<Vat>} */
const loadLeafVat = (url, species) => named(url, async () => {
  const vat = await loadVat(url.href);
  checkLeafVat(vat, species);
  return vat;
});

/**
 * Runs a read of `url`, naming the file in its error.
 * @template T
 * @param {URL} url
 * @param {() => Promise<T>} read
 * @returns {Promise<T>}
 */
async function named(url, read) {
  try {
    return await read();
  } catch (err) {
    throw new Error(`leaf assets: ${url.href}: ${/** @type {Error} */ (err).message}; ${REGENERATE}`, { cause: err });
  }
}

/**
 * @param {URL} base the assets/organs/ folder, with a trailing slash
 * @param {string} [name] the bake's species and the name of its files: `<name>.vat.glb` and the folder `<name>/`
 * @returns {Promise<LeafAssets>}
 */
export async function loadLeafAssets(base, name = 'grass_leaf') {
  const vat = await loadLeafVat(new URL(`${name}.vat.glb`, base), name);
  const folder = new URL(`${name}/`, base);
  const manifestUrl = new URL('variants.json', folder);
  const manifestResponse = await get(manifestUrl);
  const manifest = checkManifest(await named(manifestUrl, () => manifestResponse.json()), leafParams(vat).vCollar);
  const images = await Promise.all(imageNames(manifest).map(async (file) => {
    const url = new URL(file, folder);
    const blob = await (await get(url)).blob();
    const image = await named(url,
      () => createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }));
    checkImageSize(file, image, manifest.size);
    return image;
  }));
  const { size, variants, stages } = manifest;
  return { vat, textures: { size, variants, stages, images } };
}
