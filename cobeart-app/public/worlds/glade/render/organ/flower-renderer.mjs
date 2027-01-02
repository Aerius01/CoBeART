// Flower organ renderer: instanced draws of a single-flower bake, one per group of flower records and one instance per
// flower (part-layout.mjs), from the plants and records of plant-data.mjs. Their stalks are drawn with the stems
// (stem-renderer.mjs). `capture` reads what the vertex shader makes of the records back by transform feedback.

import { createStaticBuffer, instanceAttributes, vertexAttribute } from '../gl.mjs';
import { decodeBlock } from '../vat.mjs';
import { flowerParams } from './flower-bake.mjs';
import {
  FLOWER_LOCATIONS, FLOWER_TEXTURE_UNITS, FLOWER_VARYINGS, PETAL_FRAGMENT_SHADER, PETAL_UNIT,
  SEED_HEAD_FRAGMENT_SHADER, flowerVertexShader,
} from './flower-shader.mjs';
import {
  createOrganProgram, createOrganTextures, createVertexArrays, drawGroups, groupDraws,
} from './organ-program.mjs';
import { FLOWER_STAND_UNIFORMS, PART_RECORD_UNIFORMS, setFlowerStandUniforms } from './part-glsl.mjs';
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
 * @param {WebGL2RenderingContext} gl
 * @param {import('./flower-assets.mjs').FlowerAssets} assets its bake checked with checkFlowerVat
 * @param {import('./plant-data.mjs').PlantData} data the plants
 * @param {import('./plant-data.mjs').RecordData} recordData what it draws of them
 * @returns {FlowerRenderer}
 */
export function createFlowerRenderer(gl, { vat, petal }, data, recordData) {
  const { openingStages, colouring } = flowerParams(vat);
  const isSeedHead = colouring === 'seed_head';
  const { vertexCount } = vat;
  const stageCount = vat.stageTimes.length;
  const block = (/** @type {string} */ name) => /** @type {import('../vat.mjs').VatBlock} */ (vat.blocks.get(name));

  const own = createOrganTextures(gl);
  own.createData(FLOWER_TEXTURE_UNITS.position, gl.RGB16F, vertexCount, stageCount, gl.RGB, gl.HALF_FLOAT,
    block('position').raw);
  own.createData(FLOWER_TEXTURE_UNITS.normal, gl.RG16I, vertexCount, stageCount, gl.RG_INTEGER, gl.SHORT,
    block('normal').raw);
  if (!isSeedHead) {
    own.create(PETAL_UNIT, gl.TEXTURE_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, petal);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }

  const program = createOrganProgram(gl, data, {
    label: 'flower renderer', vertexShader: ({ capture }) => flowerVertexShader({ capture, isSeedHead }),
    fragment: isSeedHead ? SEED_HEAD_FRAGMENT_SHADER : PETAL_FRAGMENT_SHADER,
    uniforms: [...Object.keys(FLOWER_TEXTURE_UNITS), ...PART_RECORD_UNIFORMS, ...FLOWER_STAND_UNIFORMS, 'openingStages',
      'colourAge', isSeedHead ? 'viewport' : 'petal'],
    varyings: FLOWER_VARYINGS,
    setConstants(_, u) {
      for (const [name, unit] of Object.entries(FLOWER_TEXTURE_UNITS)) gl.uniform1i(u[name], unit);
      if (!isSeedHead) gl.uniform1i(u.petal, PETAL_UNIT);
      gl.uniform1i(u.openingStages, openingStages);
    },
    setDraw(u, { shape }) {
      gl.uniform1f(u.fadeRate, shape.flowerFadeRate);
      setFlowerStandUniforms(gl, u, shape);
      gl.uniform1f(u.colourAge, shape.colourAge);
      if (isSeedHead) {
        const [, , width, height] = gl.getParameter(gl.VIEWPORT);
        gl.uniform2f(u.viewport, width, height);
      }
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
  const draws = () => groupDraws(recordData, 'flowers', vertexArrays);

  return {
    vertexCount,

    draw(d) {
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      program.use(d);
      own.bind();
      if (isSeedHead) {
        // Its alpha is the share of a pixel that a thin part covers: it picks the samples and is not stored.
        gl.enable(gl.CULL_FACE);
        gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        gl.colorMask(true, true, true, false);
      }
      drawGroups(gl, draws(), vat.indices.length, gl.UNSIGNED_INT);
      if (isSeedHead) {
        gl.colorMask(true, true, true, true);
        gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        gl.disable(gl.CULL_FACE);
      }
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
