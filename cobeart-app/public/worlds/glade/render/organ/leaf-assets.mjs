// Loads the single-leaf bakes and the leaf textures of assets/organs/ (GE24). Browser only; the checks are in
// leaf-bake.mjs.

import { loadVat } from '../grass/vat.mjs';
import { checkImageSize, checkLeafVat, checkManifest, leafParams } from './leaf-bake.mjs';

/** @typedef {import('../grass/vat.mjs').Vat} Vat */

const REGENERATE = 'restore it from git or regenerate with dev/organ/ (bake_grass_leaf.py, textures.py)';

/**
 * @typedef {object} LeafTextures
 * @property {[number, number]} size
 * @property {string[]} variants
 * @property {ImageBitmap[]} images two per variant, healthy then withered
 */

/**
 * @typedef {object} LeafAssets
 * @property {Vat} vat 40 vertices per leaf
 * @property {Vat} lightVat 15 vertices per leaf
 * @property {LeafTextures} textures
 */

/** @param {URL} url @returns {Promise<Response>} */
async function get(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`leaf assets: GET ${url.href} returned ${response.status}; ${REGENERATE}`);
  return response;
}

/** @param {URL} url @returns {Promise<Vat>} */
const loadLeafVat = (url) => named(url, async () => {
  const vat = await loadVat(url.href);
  checkLeafVat(vat);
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
 * @returns {Promise<LeafAssets>}
 */
export async function loadLeafAssets(base) {
  const [vat, lightVat] = await Promise.all(['grass_leaf.vat.glb', 'grass_leaf_light.vat.glb']
    .map((name) => loadLeafVat(new URL(name, base))));
  const folder = new URL('grass_leaf/', base);
  const manifestUrl = new URL('variants.json', folder);
  const manifestResponse = await get(manifestUrl);
  const manifest = checkManifest(await named(manifestUrl, () => manifestResponse.json()), leafParams(vat).vCollar);
  checkManifest(manifest, leafParams(lightVat).vCollar);
  const names = manifest.variants.flatMap((v) => [`${v}_healthy.png`, `${v}_withered.png`]);
  const images = await Promise.all(names.map(async (name) => {
    const url = new URL(name, folder);
    const blob = await (await get(url)).blob();
    const image = await named(url,
      () => createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }));
    checkImageSize(name, image, manifest.size);
    return image;
  }));
  return { vat, lightVat, textures: { size: manifest.size, variants: manifest.variants, images } };
}
