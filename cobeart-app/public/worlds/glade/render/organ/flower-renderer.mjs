// Flower organ renderer: instanced draws of a single-flower bake, one per group of flower records and one instance per
// flower (part-layout.mjs), from the plants and records of plant-data.mjs. Their stalks are drawn with the stems
// (stem-renderer.mjs). `capture` reads what the vertex shader makes of the records back by transform feedback.

import { createStaticBuffer, instanceAttributes, vertexAttribute } from '../gl.mjs';
import { decodeBlock } from '../vat.mjs';
import { flowerParams } from './flower-bake.mjs';
import {
  FLOWER_FRAGMENT_SHADER, FLOWER_LOCATIONS, FLOWER_STAND_UNIFORMS, FLOWER_TEXTURE_UNITS, FLOWER_VARYINGS,
  PART_RECORD_UNIFORMS, flowerVertexShader,
} from './flower-shader.mjs';
import { createOrganProgram, createOrganTextures, createVertexArrays } from './organ-program.mjs';
import { FLOWER_RECORD_FLOATS } from './part-layout.mjs';

/** @typedef {import('./organ-program.mjs').OrganUniforms} OrganUniforms */

/**
 * Values per vertex, flower-major, in plant coordinates and m where not said otherwise. The first seven are the same
 * for all vertices of a flower: those of part-layout.mjs readFlower, `opacity` being 1 - fade, or 0 before the birth.
 * @typedef {Record<'base' | 'direction' | 'stalk' | 'opened' | 'radius' | 'health' | 'opacity' | 'position' | 'placed',
 *   Float32Array>} FlowerCapture `position` is before the plant's lean, `placed` in arena mm
 */

/**
 * @typedef {object} FlowerRenderer
 * @property {number} vertexCount per flower
 * @property {(uniforms: OrganUniforms) => void} draw as that of the leaf renderer
 * @property {(uniforms: OrganUniforms) => FlowerCapture} capture
 * @property {() => void} dispose
 */

/**
 * Sets the uniforms of a flower's record and stand on the program in use.
 * @param {WebGL2RenderingContext} gl
 * @param {Record<string, WebGLUniformLocation | null>} u
 * @param {import('./part-layout.mjs').PartShape} shape
 */
export function setFlowerStandUniforms(gl, u, { radius, openingAge, wiltAge, flowerFadeAge, flowerFadeRate }) {
  gl.uniform1f(u.fadeRate, flowerFadeRate);
  gl.uniform1f(u.radius, radius);
  gl.uniform1f(u.openingAge, openingAge);
  gl.uniform1f(u.wiltAge, wiltAge);
  gl.uniform1f(u.flowerFadeAge, flowerFadeAge);
}

/**
 * @param {WebGL2RenderingContext} gl
 * @param {import('./flower-assets.mjs').FlowerAssets} assets its bake checked with checkFlowerVat
 * @param {import('./plant-data.mjs').PlantData} data what it draws
 * @returns {FlowerRenderer}
 */
export function createFlowerRenderer(gl, { vat, petal }, data) {
  const { openingStages } = flowerParams(vat);
  const { vertexCount } = vat;
  const stageCount = vat.stageTimes.length;
  const block = (/** @type {string} */ name) => /** @type {import('../vat.mjs').VatBlock} */ (vat.blocks.get(name));

  const own = createOrganTextures(gl);
  own.createData(FLOWER_TEXTURE_UNITS.position, gl.RGB16F, vertexCount, stageCount, gl.RGB, gl.HALF_FLOAT,
    block('position').raw);
  own.createData(FLOWER_TEXTURE_UNITS.normal, gl.RG16I, vertexCount, stageCount, gl.RG_INTEGER, gl.SHORT,
    block('normal').raw);
  own.create(FLOWER_TEXTURE_UNITS.petal, gl.TEXTURE_2D);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, petal);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  const program = createOrganProgram(gl, data, {
    label: 'flower renderer', vertexShader: flowerVertexShader, fragment: FLOWER_FRAGMENT_SHADER,
    uniforms: [...Object.keys(FLOWER_TEXTURE_UNITS), ...PART_RECORD_UNIFORMS, ...FLOWER_STAND_UNIFORMS, 'openingStages',
      'colourAge'],
    varyings: FLOWER_VARYINGS,
    setConstants(_, u) {
      for (const [name, unit] of Object.entries(FLOWER_TEXTURE_UNITS)) gl.uniform1i(u[name], unit);
      gl.uniform1i(u.openingStages, openingStages);
    },
    setDraw(u, { shape }) {
      setFlowerStandUniforms(gl, u, shape);
      gl.uniform1f(u.colourAge, shape.colourAge);
    },
  });

  const mesh = {
    part: createStaticBuffer(gl, gl.ARRAY_BUFFER, block('part').raw),
    uv: createStaticBuffer(gl, gl.ARRAY_BUFFER, decodeBlock(block('uv'))),
    indices: createStaticBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, vat.indices),
  };
  const vertexArrays = createVertexArrays(gl, () => {
    vertexAttribute(gl, mesh.part, FLOWER_LOCATIONS.part, 'uint');
    vertexAttribute(gl, mesh.uv, FLOWER_LOCATIONS.uv, 'float', 2);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indices);
  }, ({ flowers }) => instanceAttributes(gl, flowers.buffer, FLOWER_LOCATIONS.record0, FLOWER_RECORD_FLOATS));
  const draws = () => data.groups().map((group, g) =>
    ({ count: group.flowers.count, bind: () => vertexArrays.bind(group, g) }));

  return {
    vertexCount,

    draw(d) {
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      program.use(d);
      own.bind();
      for (const { bind, count } of draws()) {
        if (count === 0) continue;
        bind();
        gl.drawElementsInstanced(gl.TRIANGLES, vat.indices.length, gl.UNSIGNED_INT, 0, count);
      }
      gl.bindVertexArray(null);
    },

    capture(d) {
      own.bind();
      return /** @type {FlowerCapture} */ (program.capture(d, draws(), vertexCount));
    },

    dispose() {
      own.dispose();
      for (const buffer of Object.values(mesh)) gl.deleteBuffer(buffer);
      vertexArrays.dispose();
      program.dispose();
    },
  };
}
