// Leaf organ renderer (GE roadmap, Phase 1): one instanced draw of a single-leaf bake, one instance per living leaf
// (leaf-layout.mjs), with the plants' places and wind in a float texture (GE22). `capture` reads the clump-frame
// vertices before wind back by transform feedback. The page owns the context, the canvas size, the viewport and the
// clear.

import {
  LIGHT_DIR, VIEW_WIND_UNIFORMS, captureVertices, createDataTexture, createStaticAttribute, linkProgram,
  setViewAndWindUniforms, uniformLocations,
} from '../gl.mjs';
import { decodeBlock } from '../grass/vat.mjs';
import { padVertexStages, vertexTextureLayout } from '../grass/vat-textures.mjs';
import {
  LEAF_STAGE_ROWS, LOOK_PARAM_NAMES, checkLeafVat, leafParams, packLeafStages, stageLookup,
} from './leaf-bake.mjs';
import { LEAF_FLOATS } from './leaf-layout.mjs';
import {
  LEAF_CAPTURE_FLOATS, LEAF_CAPTURE_VARYINGS, LEAF_FRAGMENT_SHADER, LEAF_LOCATIONS, LEAF_TEXTURE_UNITS,
  leafVertexShader,
} from './leaf-shader.mjs';

/** @typedef {import('../grass/vat.mjs').Vat} Vat */
/** @typedef {import('../grass/vat.mjs').VatBlock} VatBlock */
/** @typedef {import('./leaf-assets.mjs').LeafTextures} LeafTextures */
/** @typedef {import('./leaf-layout.mjs').PlantTable} PlantTable */
/** @typedef {import('../grass/renderer.mjs').GrassDrawUniforms} DrawUniforms */

/**
 * Clump-frame values per vertex before wind and placement, leaf-major.
 * @typedef {object} LeafCapture
 * @property {Float32Array} positions 3 per vertex, m
 * @property {Float32Array} pivots 3 per vertex, the wind's pivot, m
 * @property {Float32Array} axes 3 per vertex, the wind's leaf axis
 * @property {Float32Array} browning 1 per vertex
 * @property {Float32Array} opacity 1 per vertex
 */

/**
 * @typedef {object} LeafRenderer
 * @property {number} vertexCount per leaf
 * @property {number} variantCount
 * @property {(table: PlantTable) => void} setPlants uploads the plant table
 * @property {(records: Float32Array, count: number) => void} setLeaves uploads `count` leaf records
 * @property {(uniforms: DrawUniforms) => void} draw one instanced draw of the uploaded leaves; binds its state, enables
 *   the depth test and disables culling and blending; draws into the bound framebuffer (no clear)
 * @property {() => LeafCapture} capture of the uploaded leaves
 * @property {() => void} dispose
 */

const UNIFORMS = Object.freeze([
  'position', 'normal', 'stages', 'plants', 'leafTextures', 'vertexRowWidth', 'vertexRowsPerStage', 'stageFirst',
  'stagesPerP', 'stageLast', 'plantsPerRow', 'collarBend', 'stemHeight', 'lightDir', 'vCollar', ...VIEW_WIND_UNIFORMS,
]);

/**
 * @param {WebGL2RenderingContext} gl
 * @param {Vat} vat a single-leaf bake
 * @param {LeafTextures} textures
 * @returns {LeafRenderer}
 */
export function createLeafRenderer(gl, vat, textures) {
  checkLeafVat(vat);
  const params = leafParams(vat);
  const lookup = stageLookup(vat.stageTimes);
  const stageCount = vat.stageTimes.length;
  const { vertexCount } = vat;
  const variantCount = textures.variants.length;
  const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  const layout = vertexTextureLayout(vertexCount, stageCount, maxSize);
  const layers = 2 * variantCount;
  const maxLayers = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS);
  if (layers > maxLayers) {
    throw new Error(`leaf renderer: ${variantCount} variants need ${layers} texture layers, above ` +
      `MAX_ARRAY_TEXTURE_LAYERS ${maxLayers}; list fewer variants in variants.json`);
  }

  const block = (/** @type {string} */ name) => /** @type {VatBlock} */ (vat.blocks.get(name));
  /** @type {[number, number, WebGLTexture][]} unit, target, texture */
  const bindings = [];
  const texture = (/** @type {number} */ unit, /** @type {number} */ target) => {
    const tex = createDataTexture(gl, unit, target);
    bindings.push([unit, target, tex]);
    return tex;
  };
  const tex2d = (/** @type {number} */ unit, /** @type {number} */ internal, /** @type {number} */ width,
    /** @type {number} */ height, /** @type {number} */ format, /** @type {number} */ type,
    /** @type {ArrayBufferView} */ data) => {
    texture(unit, gl.TEXTURE_2D);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, type, data);
  };
  const unpackAlignment = gl.getParameter(gl.UNPACK_ALIGNMENT);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const rows = layout.rowsPerStage * stageCount;
  tex2d(LEAF_TEXTURE_UNITS.position, gl.RGB16F, layout.width, rows, gl.RGB, gl.HALF_FLOAT,
    padVertexStages(block('position').raw, vertexCount, stageCount, 3, layout));
  tex2d(LEAF_TEXTURE_UNITS.normal, gl.RG16I, layout.width, rows, gl.RG_INTEGER, gl.SHORT,
    padVertexStages(block('normal').raw, vertexCount, stageCount, 2, layout));
  tex2d(LEAF_TEXTURE_UNITS.stages, gl.RGBA32F, stageCount, LEAF_STAGE_ROWS.length, gl.RGBA, gl.FLOAT,
    packLeafStages(vat));
  const plantTexture = texture(LEAF_TEXTURE_UNITS.plants, gl.TEXTURE_2D);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, unpackAlignment);

  const [width, height] = textures.size;
  texture(LEAF_TEXTURE_UNITS.leafTextures, gl.TEXTURE_2D_ARRAY);
  gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, width, height, layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  textures.images.forEach((image, layer) => {
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, width, height, 1, gl.RGBA, gl.UNSIGNED_BYTE, image);
  });
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  const bindTextures = () => {
    for (const [unit, target, tex] of bindings) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(target, tex);
    }
  };

  /**
   * A linked program with the uniforms that depend only on the bake already set.
   * @param {{capture: boolean}} options
   */
  const buildProgram = ({ capture }) => {
    const program = linkProgram(gl, {
      vertex: leafVertexShader({ capture }), fragment: LEAF_FRAGMENT_SHADER,
      label: `leaf renderer: ${capture ? 'capture' : 'draw'}`, varyings: capture ? LEAF_CAPTURE_VARYINGS : undefined,
    });
    const u = uniformLocations(gl, program, UNIFORMS);
    gl.useProgram(program);
    for (const [name, unit] of Object.entries(LEAF_TEXTURE_UNITS)) gl.uniform1i(u[name], unit);
    gl.uniform1i(u.vertexRowWidth, layout.width);
    gl.uniform1i(u.vertexRowsPerStage, layout.rowsPerStage);
    gl.uniform1f(u.stageFirst, lookup.first);
    gl.uniform1f(u.stagesPerP, lookup.perStage);
    gl.uniform1i(u.stageLast, lookup.last);
    gl.uniform1f(u.collarBend, params.collarBend);
    gl.uniform1f(u.stemHeight, params.stemHeight);
    gl.uniform1f(u.vCollar, params.vCollar);
    gl.uniform3fv(u.lightDir, LIGHT_DIR);
    for (const name of LOOK_PARAM_NAMES) {
      const location = gl.getUniformLocation(program, `u_decline.${name}`);
      if (!location) throw new Error(`leaf renderer: uniform u_decline.${name} is missing from the shader`);
      gl.uniform1f(location, params.decline[name]);
    }
    gl.useProgram(null);
    return { program, u };
  };
  const drawStage = buildProgram({ capture: false });

  /** @type {WebGLBuffer[]} */
  const buffers = [];
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  buffers.push(createStaticAttribute(gl, block('kind').raw, LEAF_LOCATIONS.kind, 'uint'));
  buffers.push(createStaticAttribute(gl, block('s').raw, LEAF_LOCATIONS.s, 'float'));
  buffers.push(createStaticAttribute(gl, decodeBlock(block('uv')), LEAF_LOCATIONS.uv, 'float', 2));
  const indexBuffer = /** @type {WebGLBuffer} */ (gl.createBuffer());
  buffers.push(indexBuffer);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, vat.indices, gl.STATIC_DRAW);
  const recordBuffer = /** @type {WebGLBuffer} */ (gl.createBuffer());
  buffers.push(recordBuffer);
  gl.bindBuffer(gl.ARRAY_BUFFER, recordBuffer);
  for (let k = 0; k < LEAF_FLOATS / 4; k++) {
    gl.enableVertexAttribArray(LEAF_LOCATIONS.record0 + k);
    gl.vertexAttribPointer(LEAF_LOCATIONS.record0 + k, 4, gl.FLOAT, false, LEAF_FLOATS * 4, k * 16);
    gl.vertexAttribDivisor(LEAF_LOCATIONS.record0 + k, 1);
  }
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);

  let leafCount = 0;
  let plantSize = '';
  /** @type {{program: WebGLProgram, u: Record<string, WebGLUniformLocation | null>, buffer: WebGLBuffer,
   *   feedback: WebGLTransformFeedback} | null} */
  let captureStage = null;
  let plantsPerRow = 0;
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  return {
    vertexCount,
    variantCount,

    setPlants(table) {
      gl.activeTexture(gl.TEXTURE0 + LEAF_TEXTURE_UNITS.plants);
      gl.bindTexture(gl.TEXTURE_2D, plantTexture);
      const size = `${table.width}x${table.rows}`;
      if (size !== plantSize) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, table.width, table.rows, 0, gl.RGBA, gl.FLOAT, table.data);
        plantSize = size;
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, table.width, table.rows, gl.RGBA, gl.FLOAT, table.data);
      }
      plantsPerRow = table.plantsPerRow;
    },

    setLeaves(records, count) {
      if (!Number.isInteger(count) || count < 0 || count * LEAF_FLOATS > records.length) {
        throw new Error(`leaf renderer: leaf count ${count} does not fit ${records.length} floats; pass the number of ` +
          'records written');
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, recordBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, records.subarray(0, count * LEAF_FLOATS), gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      leafCount = count;
    },

    draw(d) {
      if (!plantsPerRow) throw new Error('leaf renderer: call setPlants before draw');
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      gl.useProgram(drawStage.program);
      bindTextures();
      setViewAndWindUniforms(gl, drawStage.u, d);
      gl.uniform1i(drawStage.u.plantsPerRow, plantsPerRow);
      gl.bindVertexArray(vao);
      gl.drawElementsInstanced(gl.TRIANGLES, vat.indices.length, gl.UNSIGNED_INT, 0, leafCount);
      gl.bindVertexArray(null);
    },

    capture() {
      if (!plantsPerRow) throw new Error('leaf renderer: call setPlants before capture');
      captureStage ??= {
        ...buildProgram({ capture: true }),
        buffer: /** @type {WebGLBuffer} */ (gl.createBuffer()),
        feedback: /** @type {WebGLTransformFeedback} */ (gl.createTransformFeedback()),
      };
      const { program, u, buffer, feedback } = captureStage;
      gl.useProgram(program);
      bindTextures();
      gl.uniformMatrix4fv(u.viewProj, false, identity);
      gl.uniform1i(u.plantsPerRow, plantsPerRow);
      gl.bindVertexArray(vao);
      const raw = captureVertices(gl,
        { feedback, buffer, vertexCount, instanceCount: leafCount, floats: LEAF_CAPTURE_FLOATS });
      gl.bindVertexArray(null);
      const total = vertexCount * leafCount;
      const out = {
        positions: new Float32Array(total * 3),
        pivots: new Float32Array(total * 3),
        axes: new Float32Array(total * 3),
        browning: new Float32Array(total),
        opacity: new Float32Array(total),
      };
      for (let i = 0; i < total; i++) {
        const o = i * LEAF_CAPTURE_FLOATS;
        out.positions.set(raw.subarray(o, o + 3), 3 * i);
        out.pivots.set(raw.subarray(o + 3, o + 6), 3 * i);
        out.axes.set(raw.subarray(o + 6, o + 9), 3 * i);
        out.browning[i] = raw[o + 9];
        out.opacity[i] = raw[o + 10];
      }
      return out;
    },

    dispose() {
      for (const [, , tex] of bindings) gl.deleteTexture(tex);
      for (const buffer of buffers) gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(drawStage.program);
      if (captureStage) {
        gl.deleteTransformFeedback(captureStage.feedback);
        gl.deleteBuffer(captureStage.buffer);
        gl.deleteProgram(captureStage.program);
      }
    },
  };
}
