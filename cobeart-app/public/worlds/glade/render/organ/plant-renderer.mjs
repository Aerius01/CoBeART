// Draws the plants of one species: its leaves, flowers and stems, each by its own renderer, from the same plants and
// records and with the same wind, so that they stay together.

import { createFlowerRenderer } from './flower-renderer.mjs';
import { createLeafRenderer } from './leaf-renderer.mjs';
import { partShape } from './part-layout.mjs';
import { createStemRenderer } from './stem-renderer.mjs';

/** @typedef {Omit<import('../gl.mjs').ViewWindUniforms, 'bendHeight'>} PlantUniforms a draw's view, time and wind */

/**
 * @typedef {object} PlantCapture
 * @property {import('./leaf-renderer.mjs').LeafCapture} leaves
 * @property {import('./flower-renderer.mjs').FlowerCapture | null} flowers null for a species without
 * @property {import('./stem-renderer.mjs').StemCapture | null} stems null for a species without, as the stalks
 * @property {import('./stem-renderer.mjs').StemCapture | null} stalks
 */

/**
 * @typedef {object} PlantRenderer
 * @property {(species: import('../../engine/species.mjs').Species, uniforms: PlantUniforms) => void} draw draws all
 *   groups of its data into the bound framebuffer (no clear), whose size is the viewport's. The depth test is on
 *   afterwards, blending and culling are off
 * @property {(species: import('../../engine/species.mjs').Species, uniforms: PlantUniforms) => PlantCapture} capture
 *   what the vertex shaders make of the records, by transform feedback
 * @property {{leaf: number, flower: number, stem: number}} vertexCounts per organ
 * @property {() => void} dispose
 */

/**
 * @param {WebGL2RenderingContext} gl
 * @param {import('./species-look.mjs').SpeciesAssets} assets of the species
 * @param {import('./plant-data.mjs').PlantData} data what it draws; it may be shared with those of other species
 * @returns {PlantRenderer}
 */
export function createPlantRenderer(gl, { leaf, flower, bendHeight, hasStems }, data) {
  const leaves = createLeafRenderer(gl, leaf, data, { lifted: hasStems });
  const flowers = flower && createFlowerRenderer(gl, flower, data);
  const stems = hasStems ? createStemRenderer(gl, data) : null;
  const organUniforms = (species, uniforms) => ({ ...uniforms, bendHeight, shape: partShape(species) });
  return {
    draw(species, uniforms) {
      const d = organUniforms(species, uniforms);
      leaves.draw(d);
      flowers?.draw(d);
      stems?.draw(d);
    },
    capture(species, uniforms) {
      const d = organUniforms(species, uniforms);
      return {
        leaves: leaves.capture(d), flowers: flowers && flowers.capture(d),
        ...(stems?.capture(d) ?? { stems: null, stalks: null }),
      };
    },
    vertexCounts: { leaf: leaves.vertexCount, flower: flowers?.vertexCount ?? 0, stem: stems?.vertexCount ?? 0 },
    dispose() {
      leaves.dispose();
      flowers?.dispose();
      stems?.dispose();
    },
  };
}
