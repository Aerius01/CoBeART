// Draws the stem pieces and flowers of engine/pose-parts.mjs as instanced stand-in shapes (part-shader.mjs), placed by
// the plant table of leaf-layout.mjs. The records are uploaded at every setParts, as they hold one moment. The page
// owns the context, the canvas size, the viewport and the clear.

import { LIGHT_DIR, createDataTexture, linkProgram, uniformLocations } from '../gl.mjs';
import { FLOWER_FLOATS, STEM_FLOATS } from '../../engine/pose-parts.mjs';
import {
  FLOWER_VERTEX_SHADER, FLOWER_VERTICES, PART_FRAGMENT_SHADER, PART_LOCATION, PART_PLANT_UNIT, STEM_VERTEX_SHADER,
  STEM_VERTICES,
} from './part-shader.mjs';

/**
 * @typedef {object} PartRenderer
 * @property {(table: import('./leaf-layout.mjs').PlantTable) => void} setPlants uploads the used rows of the table
 * @property {(parts: import('../../engine/pose-parts.mjs').PartRecords) => void} setParts uploads the records
 * @property {(viewProj: Float32Array) => void} draw enables the depth test and disables culling and blending; draws
 *   into the bound framebuffer (no clear)
 * @property {() => void} dispose
 */

/**
 * @param {WebGL2RenderingContext} gl
 * @returns {PartRenderer}
 */
export function createPartRenderer(gl) {
  const plantTexture = createDataTexture(gl, PART_PLANT_UNIT, gl.TEXTURE_2D);
  let plantsPerRow = 0;

  /** One kind of part: its program, its records' buffer and how many there are. */
  const createKind = (vertex, floats, vertices, label) => {
    const program = linkProgram(gl, { vertex, fragment: PART_FRAGMENT_SHADER, label: `part renderer: ${label}` });
    const u = uniformLocations(gl, program, ['viewProj', 'plants', 'plantsPerRow', 'lightDir']);
    gl.useProgram(program);
    gl.uniform1i(u.plants, PART_PLANT_UNIT);
    gl.uniform3fv(u.lightDir, LIGHT_DIR);
    const vao = /** @type {WebGLVertexArrayObject} */ (gl.createVertexArray());
    const buffer = /** @type {WebGLBuffer} */ (gl.createBuffer());
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (let k = 0; k < floats / 4; k++) {
      gl.enableVertexAttribArray(PART_LOCATION + k);
      gl.vertexAttribPointer(PART_LOCATION + k, 4, gl.FLOAT, false, floats * 4, k * 16);
      gl.vertexAttribDivisor(PART_LOCATION + k, 1);
    }
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return { program, u, vao, buffer, floats, vertices, count: 0 };
  };
  const stems = createKind(STEM_VERTEX_SHADER, STEM_FLOATS, STEM_VERTICES, 'stems');
  const flowers = createKind(FLOWER_VERTEX_SHADER, FLOWER_FLOATS, FLOWER_VERTICES, 'flowers');
  const kinds = [stems, flowers];

  const upload = (kind, records, count) => {
    kind.count = count;
    // To bufferData a length of 0 means up to the end of the array.
    if (count === 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, kind.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, records, gl.DYNAMIC_DRAW, 0, count * kind.floats);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  };

  return {
    setPlants(table) {
      gl.activeTexture(gl.TEXTURE0 + PART_PLANT_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, plantTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, table.width, table.rows, 0, gl.RGBA, gl.FLOAT, table.data);
      plantsPerRow = table.plantsPerRow;
    },

    setParts(parts) {
      upload(stems, parts.stems, parts.stemCount);
      upload(flowers, parts.flowers, parts.flowerCount);
    },

    draw(viewProj) {
      if (!plantsPerRow) throw new Error('part renderer: call setPlants before draw');
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0 + PART_PLANT_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, plantTexture);
      for (const { program, u, vao, vertices, count } of kinds) {
        if (count === 0) continue;
        gl.useProgram(program);
        gl.uniformMatrix4fv(u.viewProj, false, viewProj);
        gl.uniform1i(u.plantsPerRow, plantsPerRow);
        gl.bindVertexArray(vao);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, vertices, count);
      }
      gl.bindVertexArray(null);
    },

    dispose() {
      gl.deleteTexture(plantTexture);
      for (const { program, vao, buffer } of kinds) {
        gl.deleteProgram(program);
        gl.deleteVertexArray(vao);
        gl.deleteBuffer(buffer);
      }
    },
  };
}
