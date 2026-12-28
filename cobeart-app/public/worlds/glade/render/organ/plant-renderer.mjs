// Draws the plants of one species: its leaves, flowers and stems, each by its own renderer, from the same plants and
// records and with the same wind, so that they stay together. drawPlants draws those of several species.

import { createFlowerRenderer } from './flower-renderer.mjs';
import { createLeafRenderer } from './leaf-renderer.mjs';
import { partShape } from './part-layout.mjs';
import { createRecordData } from './plant-data.mjs';
import { createStemRenderer } from './stem-renderer.mjs';

/** @typedef {Omit<import('../gl.mjs').ViewWindUniforms, 'bendHeight'>} PlantUniforms a draw's view, time and wind */

/**
 * @typedef {object} PlantCapture
 * @property {import('./leaf-renderer.mjs').LeafCapture} leaves
 * @property {import('./flower-renderer.mjs').FlowerCapture | null} flowers null for a species without drawn ones
 * @property {import('./stem-renderer.mjs').StemCapture | null} stems null for a species without, as the stalks
 * @property {import('./stem-renderer.mjs').StemCapture | null} stalks
 */

/**
 * @typedef {object} PlantRenderer
 * @property {import('./plant-data.mjs').RecordData['setGroups']} setGroups the records of the plants of this species,
 *   which are all that it draws
 * @property {(species: import('../../engine/species.mjs').Species, uniforms: PlantUniforms) => void} drawSolid draws
 *   the leaves and flowers
 * @property {(species: import('../../engine/species.mjs').Species, uniforms: PlantUniforms) => void} drawStems draws
 *   the stems, blended over what is there
 * @property {(species: import('../../engine/species.mjs').Species, uniforms: PlantUniforms) => PlantCapture} capture
 *   what the vertex shaders make of the records, by transform feedback
 * @property {{leaf: number, flower: number, stem: number}} vertexCounts per organ
 * @property {() => void} dispose
 */

/**
 * @param {WebGL2RenderingContext} gl
 * @param {import('./species-look.mjs').SpeciesAssets} assets of the species
 * @param {import('./plant-data.mjs').PlantData} data the plant table, which it may share with those of other species
 * @returns {PlantRenderer}
 */
export function createPlantRenderer(gl, { leaf, flower, bendHeight, hasStems }, data) {
  const recordData = createRecordData(gl);
  const leaves = createLeafRenderer(gl, leaf, data, recordData, { lifted: hasStems });
  const flowers = flower && createFlowerRenderer(gl, flower, data, recordData);
  const stems = hasStems ? createStemRenderer(gl, data, recordData) : null;
  const organUniforms = (species, uniforms) => ({ ...uniforms, bendHeight, shape: partShape(species) });
  return {
    setGroups: recordData.setGroups,
    drawSolid(species, uniforms) {
      const d = organUniforms(species, uniforms);
      leaves.draw(d);
      flowers?.draw(d);
    },
    drawStems: (species, uniforms) => stems?.draw(organUniforms(species, uniforms)),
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
      recordData.dispose();
    },
  };
}

/**
 * Draws the plants of several species into the bound framebuffer (no clear), whose size is the viewport's. The stems of
 * all come last, as they are blended over what is drawn before. The depth test is on afterwards, blending and culling
 * are off.
 * @param {readonly {renderer: PlantRenderer, species: import('../../engine/species.mjs').Species}[]} drawn
 * @param {PlantUniforms} uniforms
 */
export function drawPlants(drawn, uniforms) {
  for (const { renderer, species } of drawn) renderer.drawSolid(species, uniforms);
  for (const { renderer, species } of drawn) renderer.drawStems(species, uniforms);
}
