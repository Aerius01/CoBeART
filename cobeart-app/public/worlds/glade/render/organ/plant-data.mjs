// What the graphics card holds of the plants drawn: the plant table as a texture, one for the renderers of all organs
// and species, and in buffers the records of the groups (part-layout.mjs) of one species, for the renderers of its
// organs. It knows no shader and draws nothing.

import { createDataTexture } from '../gl.mjs';
import { RECORD_KINDS } from './part-groups.mjs';

/** The texture unit of the plant table in every organ's program. */
export const PLANT_UNIT = 3;

/**
 * The records of one group on the graphics card. The buffers stay the same objects for good, so a vertex array may
 * point to them.
 * @typedef {Record<import('./part-groups.mjs').RecordKey, {buffer: WebGLBuffer, count: number}> & {version: number}
 *   } GroupBuffers
 */

/**
 * @typedef {object} PlantData
 * @property {(table: import('./leaf-layout.mjs').PlantTable) => void} setPlants uploads the used rows of
 *   the plant table
 * @property {() => number} bindPlants binds the plant table to PLANT_UNIT; returns the plants per texture row
 * @property {() => void} dispose
 */

/**
 * The records of the plants of one species.
 * @typedef {object} RecordData
 * @property {(groups: readonly import('./part-layout.mjs').PartGroup[]) => void} setGroups makes these the groups drawn
 *   and uploads those whose version is not the one uploaded for their place in the list
 * @property {() => readonly GroupBuffers[]} groups those drawn
 * @property {() => void} dispose
 */

/**
 * @param {WebGL2RenderingContext} gl
 * @returns {PlantData}
 */
export function createPlantData(gl) {
  const texture = createDataTexture(gl, PLANT_UNIT, gl.TEXTURE_2D);
  let size = '';
  let plantsPerRow = 0;

  return {
    setPlants(table) {
      gl.activeTexture(gl.TEXTURE0 + PLANT_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      const newSize = `${table.width}x${table.rows}`;
      if (newSize !== size) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, table.width, table.rows, 0, gl.RGBA, gl.FLOAT, table.data);
        size = newSize;
      } else {
        const usedRows = Math.ceil(table.used / table.plantsPerRow);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, table.width, usedRows, gl.RGBA, gl.FLOAT, table.data);
      }
      plantsPerRow = table.plantsPerRow;
    },

    bindPlants() {
      if (!plantsPerRow) throw new Error('plant data: call setPlants before drawing or capturing');
      gl.activeTexture(gl.TEXTURE0 + PLANT_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      return plantsPerRow;
    },

    dispose: () => gl.deleteTexture(texture),
  };
}

/**
 * @param {WebGL2RenderingContext} gl
 * @returns {RecordData}
 */
export function createRecordData(gl) {
  /** By place in the list; kept when it gets shorter. @type {GroupBuffers[]} */
  const uploads = [];
  let groupCount = 0;

  const createUpload = () => /** @type {GroupBuffers} */ ({
    ...Object.fromEntries(Object.keys(RECORD_KINDS).map((key) => [key, { buffer: gl.createBuffer(), count: 0 }])),
    version: NaN,
  });

  const uploadGroup = (upload, group, g) => {
    for (const [key, { count: counted, floats }] of Object.entries(RECORD_KINDS)) {
      const records = group[key];
      const count = group[counted];
      if (!Number.isInteger(count) || count < 0 || count * floats > records.length) {
        throw new Error(`record data: ${counted} ${count} of group ${g} does not fit ${records.length} floats; pass ` +
          'the number of records written');
      }
      // To bufferData a length of 0 means up to the end of the array.
      if (count > 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, upload[key].buffer);
        gl.bufferData(gl.ARRAY_BUFFER, records, gl.DYNAMIC_DRAW, 0, count * floats);
      }
      upload[key].count = count;
    }
    upload.version = group.version;
  };

  return {
    setGroups(groups) {
      while (uploads.length < groups.length) uploads.push(createUpload());
      groups.forEach((group, g) => {
        if (uploads[g].version !== group.version) uploadGroup(uploads[g], group, g);
      });
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      groupCount = groups.length;
    },

    groups: () => uploads.slice(0, groupCount),

    dispose() {
      for (const upload of uploads) for (const key of Object.keys(RECORD_KINDS)) gl.deleteBuffer(upload[key].buffer);
    },
  };
}
