// What the renderers of all organs share: a program for drawing and one for capturing with the uniforms every organ
// needs, its textures, and a vertex array per group of records.

import {
  LIGHT_DIR, VIEW_WIND_UNIFORMS, captureVertices, createDataTexture, linkProgram, setViewAndWindUniforms,
  uniformLocations,
} from '../gl.mjs';
import { PLANT_UNIT } from './plant-data.mjs';

/** @typedef {import('./plant-data.mjs').PlantData} PlantData */
/** @typedef {import('./plant-data.mjs').RecordData} RecordData */
/** @typedef {import('./plant-data.mjs').GroupBuffers} GroupBuffers */

/**
 * A draw's uniforms, the same for all organs of a plant.
 * @typedef {import('../gl.mjs').ViewWindUniforms & {shape: import('./part-layout.mjs').PartShape}} OrganUniforms
 */
/** @typedef {Record<string, WebGLUniformLocation | null>} Locations */

const SHARED_UNIFORMS = Object.freeze([
  'plants', 'plantsPerRow', 'lightDir', 'stemElongationAge', ...VIEW_WIND_UNIFORMS,
]);

/**
 * @typedef {object} ProgramSpec
 * @property {string} label names the renderer in errors
 * @property {(options: {capture: boolean}) => string} vertexShader
 * @property {string} fragment
 * @property {readonly string[]} uniforms names beside SHARED_UNIFORMS
 * @property {Readonly<Record<string, number>>} varyings floats of each captured output by its name without `tf_`
 * @property {(program: WebGLProgram, u: Locations) => void} setConstants sets the uniforms that never change
 * @property {(u: Locations, d: OrganUniforms) => void} [setDraw] sets those of a draw beside the shared ones
 */

/**
 * @typedef {object} OrganProgram
 * @property {(d: OrganUniforms) => void} use puts the program for drawing in use with the uniforms of `d`
 * @property {(d: OrganUniforms, draws: readonly {bind: () => void, count: number}[], vertexCount: number) =>
 *   Record<string, Float32Array>} capture runs the vertex shader over every vertex of the instances of `draws`; each
 *   output by name, instance after instance
 * @property {() => void} dispose
 */

/**
 * @param {WebGL2RenderingContext} gl
 * @param {PlantData} data
 * @param {ProgramSpec} spec
 * @returns {OrganProgram}
 */
export function createOrganProgram(gl, data, spec) {
  const { label, vertexShader, fragment, uniforms, varyings, setConstants, setDraw } = spec;
  const build = (/** @type {boolean} */ capture) => {
    const program = linkProgram(gl, {
      vertex: vertexShader({ capture }), fragment, label: `${label}: ${capture ? 'capture' : 'draw'}`,
      varyings: capture ? Object.keys(varyings).map((name) => `tf_${name}`) : undefined,
    });
    const u = uniformLocations(gl, program, [...SHARED_UNIFORMS, ...uniforms]);
    gl.useProgram(program);
    gl.uniform1i(u.plants, PLANT_UNIT);
    gl.uniform3fv(u.lightDir, LIGHT_DIR);
    setConstants(program, u);
    gl.useProgram(null);
    return { program, u };
  };
  const use = ({ program, u }, d) => {
    gl.useProgram(program);
    setViewAndWindUniforms(gl, u, d);
    gl.uniform1f(u.stemElongationAge, d.shape.elongationAge);
    gl.uniform1i(u.plantsPerRow, data.bindPlants());
    setDraw?.(u, d);
  };
  const drawStage = build(false);
  /** @type {(ReturnType<typeof build> & {buffer: WebGLBuffer, feedback: WebGLTransformFeedback}) | null} */
  let captureStage = null;
  const floats = Object.values(varyings).reduce((sum, size) => sum + size, 0);

  return {
    use: (d) => use(drawStage, d),

    capture(d, draws, vertexCount) {
      captureStage ??= {
        ...build(true),
        buffer: /** @type {WebGLBuffer} */ (gl.createBuffer()),
        feedback: /** @type {WebGLTransformFeedback} */ (gl.createTransformFeedback()),
      };
      const { buffer, feedback } = captureStage;
      use(captureStage, d);
      const total = vertexCount * draws.reduce((sum, { count }) => sum + count, 0);
      const out = Object.fromEntries(Object.entries(varyings).map(([name, size]) =>
        [name, new Float32Array(total * size)]));
      let vertex = 0;
      for (const { bind, count } of draws) {
        if (count === 0) continue;
        bind();
        const raw = captureVertices(gl, { feedback, buffer, vertexCount, instanceCount: count, floats });
        for (let o = 0; o < raw.length; o += floats, vertex++) {
          let at = o;
          for (const [name, size] of Object.entries(varyings)) {
            out[name].set(raw.subarray(at, at + size), vertex * size);
            at += size;
          }
        }
      }
      gl.bindVertexArray(null);
      return out;
    },

    dispose() {
      gl.deleteProgram(drawStage.program);
      if (captureStage === null) return;
      gl.deleteProgram(captureStage.program);
      gl.deleteBuffer(captureStage.buffer);
      gl.deleteTransformFeedback(captureStage.feedback);
    },
  };
}

/**
 * One vertex array per place in the list of groups, made when it is first drawn: `bindMesh` binds the mesh of an
 * instance to it and `bindRecords` the records of the group, whose buffers stay the same for good.
 * @param {WebGL2RenderingContext} gl
 * @param {() => void} bindMesh
 * @param {(group: GroupBuffers) => void} bindRecords
 * @returns {{bind: (group: GroupBuffers, g: number) => void, dispose: () => void}}
 */
export function createVertexArrays(gl, bindMesh, bindRecords) {
  /** @type {WebGLVertexArrayObject[]} */
  const arrays = [];
  return {
    bind(group, g) {
      if (arrays[g] !== undefined) {
        gl.bindVertexArray(arrays[g]);
        return;
      }
      arrays[g] = /** @type {WebGLVertexArrayObject} */ (gl.createVertexArray());
      gl.bindVertexArray(arrays[g]);
      bindMesh();
      bindRecords(group);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    },
    dispose() {
      for (const array of arrays) gl.deleteVertexArray(array);
    },
  };
}

/**
 * The draws of an organ whose instances are the records under `key`, one per group.
 * @param {RecordData} recordData
 * @param {import('./part-groups.mjs').RecordKey} key
 * @param {ReturnType<typeof createVertexArrays>} vertexArrays
 * @returns {{bind: () => void, count: number}[]}
 */
export const groupDraws = (recordData, key, vertexArrays) => recordData.groups().map((group, g) =>
  ({ count: group[key].count, bind: () => vertexArrays.bind(group, g) }));

/**
 * One instanced draw per entry of `draws` that has instances, with the program in use.
 * @param {WebGL2RenderingContext} gl
 * @param {readonly {bind: () => void, count: number}[]} draws
 * @param {number} indexCount of the mesh of an instance
 * @param {number} indexType
 */
export function drawGroups(gl, draws, indexCount, indexType) {
  for (const { bind, count } of draws) {
    if (count === 0) continue;
    bind();
    gl.drawElementsInstanced(gl.TRIANGLES, indexCount, indexType, 0, count);
  }
  gl.bindVertexArray(null);
}

/**
 * The textures of an organ, each at its unit.
 * @typedef {object} OrganTextures
 * @property {(unit: number, target: number) => WebGLTexture} create a new one, bound, as createDataTexture makes it
 * @property {(unit: number, internal: number, width: number, height: number, format: number, type: number,
 *   values: ArrayBufferView) => void} createData a TEXTURE_2D of tightly packed values
 * @property {() => void} bind binds all of them, before a draw
 * @property {() => void} dispose
 */

/** @param {WebGL2RenderingContext} gl @returns {OrganTextures} */
export function createOrganTextures(gl) {
  /** @type {[number, number, WebGLTexture][]} unit, target, texture */
  const textures = [];
  const create = (/** @type {number} */ unit, /** @type {number} */ target) => {
    const texture = createDataTexture(gl, unit, target);
    textures.push([unit, target, texture]);
    return texture;
  };
  return {
    create,
    createData(unit, internal, width, height, format, type, values) {
      const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      if (Math.max(width, height) > maxSize) {
        throw new Error(`organ texture: ${width} x ${height} values do not fit MAX_TEXTURE_SIZE ${maxSize}; bake the ` +
          'organ with fewer vertices or stages');
      }
      create(unit, gl.TEXTURE_2D);
      const unpackAlignment = gl.getParameter(gl.UNPACK_ALIGNMENT);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, type, values);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, unpackAlignment);
    },
    bind() {
      for (const [unit, target, texture] of textures) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(target, texture);
      }
    },
    dispose() {
      for (const [, , texture] of textures) gl.deleteTexture(texture);
    },
  };
}
