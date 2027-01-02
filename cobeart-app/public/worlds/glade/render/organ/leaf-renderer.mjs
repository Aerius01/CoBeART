// Leaf organ renderer: instanced draws of a single-leaf bake, one per group of leaf records and one instance per leaf
// (leaf-layout.mjs), from the plants and records of plant-data.mjs. `capture` reads the vertices before wind and after
// it back by transform feedback. The page owns the context, the canvas size, the viewport and the clear.

import { createStaticBuffer, instanceAttributes, vertexAttribute } from '../gl.mjs';
import { decodeBlock } from '../vat.mjs';
import {
  LEAF_STAGE_ROWS, LOOK_PARAM_NAMES, leafParams, packLeafStages, stageLookup,
} from './leaf-bake.mjs';
import { LEAF_FLOATS } from './leaf-layout.mjs';
import {
  LEAF_FRAGMENT_SHADER, LEAF_LOCATIONS, LEAF_TEXTURE_UNITS, LEAF_VARYINGS, leafVertexShader,
} from './leaf-shader.mjs';
import {
  createOrganProgram, createOrganTextures, createVertexArrays, drawGroups, groupDraws,
} from './organ-program.mjs';
import { LIFT_FLOATS } from './part-layout.mjs';

/** @typedef {import('../vat.mjs').Vat} Vat */
/** @typedef {import('../vat.mjs').VatBlock} VatBlock */
/** @typedef {import('./leaf-assets.mjs').LeafTextures} LeafTextures */
/** @typedef {import('./organ-program.mjs').OrganUniforms} OrganUniforms */

/**
 * Values per vertex, leaf-major: all but `placed` in the clump frame before wind and placement.
 * @typedef {object} LeafCapture
 * @property {Float32Array} position 3 per vertex, m
 * @property {Float32Array} pivot 3 per vertex, the wind's pivot, m
 * @property {Float32Array} axis 3 per vertex, the wind's leaf axis
 * @property {Float32Array} browning 1 per vertex
 * @property {Float32Array} opacity 1 per vertex
 * @property {Float32Array} placed 3 per vertex, after wind and placement, arena mm
 * @property {Float32Array} base 3 per vertex, where the leaf starts, m
 */

/**
 * @typedef {object} LeafRenderer
 * @property {number} vertexCount per leaf
 * @property {number} variantCount
 * @property {(uniforms: OrganUniforms) => void} draw one instanced draw per group; binds its state,
 *   enables the depth test and disables culling and blending; draws into the bound framebuffer (no clear)
 * @property {(uniforms: OrganUniforms) => LeafCapture} capture of the uploaded leaves
 * @property {() => void} dispose
 */

const UNIFORMS = Object.freeze([
  'position', 'normal', 'stages', 'leafTextures', 'stageFirst', 'stagesPerP', 'stageLast', 'collarBend',
  'sheathLength', 'healthStages', 'vCollar', 'bladeWidth',
]);

/**
 * @param {WebGL2RenderingContext} gl
 * @param {import('./leaf-assets.mjs').LeafAssets} assets its bake checked with checkLeafVat
 * @param {import('./plant-data.mjs').PlantData} data the plants
 * @param {import('./plant-data.mjs').RecordData} recordData what it draws of them
 * @param {{lifted: boolean}} options whether its leaves grow on stem pieces and so have lifts
 * @returns {LeafRenderer}
 */
export function createLeafRenderer(gl, { vat, textures }, data, recordData, { lifted }) {
  const params = leafParams(vat);
  const lookup = stageLookup(vat.stageTimes);
  const stageCount = vat.stageTimes.length;
  const { vertexCount } = vat;
  const variantCount = textures.variants.length;
  const healthStages = textures.stages.length;
  const layers = healthStages * variantCount;
  const maxLayers = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS);
  if (layers > maxLayers) {
    throw new Error(`leaf renderer: ${variantCount} variants of ${healthStages} stages need ${layers} texture ` +
      `layers, above MAX_ARRAY_TEXTURE_LAYERS ${maxLayers}; list fewer variants or stages in variants.json`);
  }

  const block = (/** @type {string} */ name) => /** @type {VatBlock} */ (vat.blocks.get(name));
  const own = createOrganTextures(gl);
  own.createData(LEAF_TEXTURE_UNITS.position, gl.RGB16F, vertexCount, stageCount, gl.RGB, gl.HALF_FLOAT,
    block('position').raw);
  own.createData(LEAF_TEXTURE_UNITS.normal, gl.RG16I, vertexCount, stageCount, gl.RG_INTEGER, gl.SHORT,
    block('normal').raw);
  own.createData(LEAF_TEXTURE_UNITS.stages, gl.RGBA32F, stageCount, LEAF_STAGE_ROWS.length, gl.RGBA, gl.FLOAT,
    packLeafStages(vat));

  const [width, height] = textures.size;
  own.create(LEAF_TEXTURE_UNITS.leafTextures, gl.TEXTURE_2D_ARRAY);
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, width, height, layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  textures.images.forEach((image, layer) => {
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, width, height, 1, gl.RGBA, gl.UNSIGNED_BYTE, image);
  });
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  const program = createOrganProgram(gl, data, {
    label: 'leaf renderer', vertexShader: ({ capture }) => leafVertexShader({ capture, lifted }),
    fragment: LEAF_FRAGMENT_SHADER, uniforms: UNIFORMS,
    varyings: LEAF_VARYINGS,
    setConstants(linked, u) {
      for (const [name, unit] of Object.entries(LEAF_TEXTURE_UNITS)) gl.uniform1i(u[name], unit);
      gl.uniform1f(u.stageFirst, lookup.first);
      gl.uniform1f(u.stagesPerP, lookup.perStage);
      gl.uniform1i(u.stageLast, lookup.last);
      gl.uniform1f(u.collarBend, params.collarBend);
      gl.uniform1f(u.sheathLength, params.sheathLength);
      gl.uniform1i(u.healthStages, healthStages);
      gl.uniform1f(u.vCollar, params.vCollar);
      for (const name of LOOK_PARAM_NAMES) {
        const location = gl.getUniformLocation(linked, `u_decline.${name}`);
        if (!location) throw new Error(`leaf renderer: uniform u_decline.${name} is missing from the shader`);
        gl.uniform1f(location, params.decline[name]);
      }
    },
    setDraw(u, { shape }) {
      gl.uniform1f(u.bladeWidth, shape.bladeWidth);
    },
  });

  const mesh = {
    kind: createStaticBuffer(gl, gl.ARRAY_BUFFER, block('kind').raw),
    s: createStaticBuffer(gl, gl.ARRAY_BUFFER, block('s').raw),
    uv: createStaticBuffer(gl, gl.ARRAY_BUFFER, decodeBlock(block('uv'))),
    indices: createStaticBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, vat.indices),
  };
  const vertexArrays = createVertexArrays(gl, () => {
    vertexAttribute(gl, mesh.kind, LEAF_LOCATIONS.kind, 'uint');
    vertexAttribute(gl, mesh.s, LEAF_LOCATIONS.s, 'float');
    vertexAttribute(gl, mesh.uv, LEAF_LOCATIONS.uv, 'float', 2);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indices);
  }, ({ records, lifts }) => {
    instanceAttributes(gl, records.buffer, LEAF_LOCATIONS.record0, LEAF_FLOATS);
    if (lifted) instanceAttributes(gl, lifts.buffer, LEAF_LOCATIONS.lift, LIFT_FLOATS);
  });
  const draws = () => {
    recordData.groups().forEach(({ records, lifts }, g) => {
      if (lifted && lifts.count !== records.count) {
        throw new Error(`leaf renderer: group ${g} has ${lifts.count} lifts for ${records.count} leaves; write one ` +
          'per leaf of a species with stems (poseStepParts, writeRecords)');
      }
    });
    return groupDraws(recordData, 'records', vertexArrays);
  };

  return {
    vertexCount,
    variantCount,

    draw(d) {
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      program.use(d);
      own.bind();
      drawGroups(gl, draws(), vat.indices.length, gl.UNSIGNED_INT);
    },

    capture(d) {
      own.bind();
      return /** @type {LeafCapture} */ (program.capture(d, draws(), vertexCount));
    },

    dispose() {
      own.dispose();
      for (const buffer of Object.values(mesh)) gl.deleteBuffer(buffer);
      vertexArrays.dispose();
      program.dispose();
    },
  };
}
