// WebGL2 helpers shared by the Glade renderers.

/**
 * @typedef {object} ProgramSpec
 * @property {string} vertex GLSL source
 * @property {string} fragment GLSL source
 * @property {string} label names the program in errors
 * @property {readonly string[]} [varyings] interleaved transform feedback outputs
 */

/**
 * Compiles and links a program. On failure every shader and the program are deleted and the Error holds the GL log.
 * @param {WebGL2RenderingContext} gl
 * @param {ProgramSpec} spec
 * @returns {WebGLProgram}
 */
export function linkProgram(gl, { vertex, fragment, label, varyings }) {
  const program = /** @type {WebGLProgram} */ (gl.createProgram());
  /** @type {WebGLShader[]} */
  const shaders = [];
  try {
    for (const [type, source, stage] of /** @type {const} */ ([
      [gl.VERTEX_SHADER, vertex, 'vertex'], [gl.FRAGMENT_SHADER, fragment, 'fragment']])) {
      const shader = /** @type {WebGLShader} */ (gl.createShader(type));
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(`${label} ${stage} shader does not compile; fix its GLSL source:\n` +
          gl.getShaderInfoLog(shader));
      }
      gl.attachShader(program, shader);
    }
    if (varyings) gl.transformFeedbackVaryings(program, [...varyings], gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`${label} program does not link; fix its GLSL sources:\n${gl.getProgramInfoLog(program)}`);
    }
    return program;
  } catch (err) {
    gl.deleteProgram(program);
    throw err;
  } finally {
    for (const shader of shaders) gl.deleteShader(shader);
  }
}

/** @returns {readonly number[]} the unit vector along [0.3, -0.4, 1] */
const lightDirection = () => {
  const l = [0.3, -0.4, 1.0];
  const n = Math.hypot(...l);
  return l.map((c) => c / n);
};

/** Unit vector toward the light, arena axes, shared by the Glade renderers. */
export const LIGHT_DIR = Object.freeze(lightDirection());

/**
 * Uniform locations of a program by name (without the u_ prefix); null for a uniform the program does not use.
 * @param {WebGL2RenderingContext} gl
 * @param {WebGLProgram} program
 * @param {readonly string[]} names
 * @returns {Record<string, WebGLUniformLocation | null>}
 */
export function uniformLocations(gl, program, names) {
  return Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, `u_${name}`)]));
}

/** Names of the uniforms setViewAndWindUniforms sets. */
export const VIEW_WIND_UNIFORMS = Object.freeze([
  'viewProj', 'time', 'bendHeight', 'speedRef', 'leafBend', 'leafSwayHz', 'flutter', 'flutterHz', 'flip',
  'dryWindResponse',
]);

/**
 * The values of one draw's view, time and wind uniforms.
 * @typedef {object} ViewWindUniforms
 * @property {Float32Array} viewProj column-major
 * @property {number} time s
 * @property {number} bendHeight model m, the height up to which the species' plants bend in the wind
 * @property {number} speedRef m/s
 * @property {number} leafBend rad
 * @property {number} leafSwayHz
 * @property {number} flutter rad
 * @property {number} flutterHz
 * @property {[number, number]} flip m/s
 * @property {number} dryWindResponse wind drive factor of a dead leaf
 */

/**
 * Sets the per-draw uniforms of glsl.mjs GLSL_WIND_UNIFORMS on the program in use.
 * @param {WebGL2RenderingContext} gl
 * @param {Record<string, WebGLUniformLocation | null>} u
 * @param {ViewWindUniforms} d
 */
export function setViewAndWindUniforms(gl, u, d) {
  if (!(d.bendHeight > 0)) {
    throw new Error(`wind uniforms: bendHeight is ${d.bendHeight}; give every organ of a plant that of its species ` +
      '(SPECIES_LOOK of render/organ/species-look.mjs)');
  }
  gl.uniformMatrix4fv(u.viewProj, false, d.viewProj);
  gl.uniform1f(u.time, d.time);
  gl.uniform1f(u.bendHeight, d.bendHeight);
  gl.uniform1f(u.speedRef, d.speedRef);
  gl.uniform1f(u.leafBend, d.leafBend);
  gl.uniform1f(u.leafSwayHz, d.leafSwayHz);
  gl.uniform1f(u.flutter, d.flutter);
  gl.uniform1f(u.flutterHz, d.flutterHz);
  gl.uniform2f(u.flip, d.flip[0], d.flip[1]);
  gl.uniform1f(u.dryWindResponse, d.dryWindResponse);
}

/**
 * A new texture bound to `unit`, unfiltered and clamped, for data read with texelFetch.
 * @param {WebGL2RenderingContext} gl
 * @param {number} unit
 * @param {number} target
 * @returns {WebGLTexture}
 */
export function createDataTexture(gl, unit, target) {
  const tex = /** @type {WebGLTexture} */ (gl.createTexture());
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(target, tex);
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

/**
 * A buffer whose contents never change.
 * @param {WebGL2RenderingContext} gl
 * @param {number} target ARRAY_BUFFER, or ELEMENT_ARRAY_BUFFER while no vertex array is bound
 * @param {ArrayBufferView} data
 * @returns {WebGLBuffer}
 */
export function createStaticBuffer(gl, target, data) {
  const buffer = /** @type {WebGLBuffer} */ (gl.createBuffer());
  gl.bindBuffer(target, buffer);
  gl.bufferData(target, data, gl.STATIC_DRAW);
  gl.bindBuffer(target, null);
  return buffer;
}

/**
 * Makes `buffer` an attribute per vertex of the bound vertex array.
 * @param {WebGL2RenderingContext} gl
 * @param {WebGLBuffer} buffer
 * @param {number} location
 * @param {'uint' | 'float'} kind
 * @param {number} [components]
 */
export function vertexAttribute(gl, buffer, location, kind, components = 1) {
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.enableVertexAttribArray(location);
  if (kind === 'uint') gl.vertexAttribIPointer(location, components, gl.UNSIGNED_INT, 0, 0);
  else gl.vertexAttribPointer(location, components, gl.FLOAT, false, 0, 0);
}

/**
 * Makes records of `floats` floats in `buffer` vec4 attributes per instance of the bound vertex array, from `location`
 * on.
 * @param {WebGL2RenderingContext} gl
 * @param {WebGLBuffer} buffer
 * @param {number} location
 * @param {number} floats a multiple of 4
 */
export function instanceAttributes(gl, buffer, location, floats) {
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (let k = 0; k < floats / 4; k++) {
    gl.enableVertexAttribArray(location + k);
    gl.vertexAttribPointer(location + k, 4, gl.FLOAT, false, floats * 4, k * 16);
    gl.vertexAttribDivisor(location + k, 1);
  }
}

/**
 * Runs the vertex shader over every vertex of every instance with rasterisation off and reads the interleaved
 * varyings back. The capture program must be in use and its vertex array bound.
 * @param {WebGL2RenderingContext} gl
 * @param {object} spec
 * @param {WebGLTransformFeedback} spec.feedback
 * @param {WebGLBuffer} spec.buffer receives the varyings; resized to fit
 * @param {number} spec.vertexCount per instance
 * @param {number} spec.instanceCount
 * @param {number} spec.floats varying floats per vertex
 * @returns {Float32Array} instance-major, then vertex, then float
 */
export function captureVertices(gl, { feedback, buffer, vertexCount, instanceCount, floats }) {
  const raw = new Float32Array(vertexCount * instanceCount * floats);
  gl.bindBuffer(gl.COPY_READ_BUFFER, buffer);
  gl.bufferData(gl.COPY_READ_BUFFER, raw.byteLength, gl.STREAM_READ);
  gl.bindBuffer(gl.COPY_READ_BUFFER, null);
  gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
  gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, buffer);
  gl.enable(gl.RASTERIZER_DISCARD);
  gl.beginTransformFeedback(gl.POINTS);
  gl.drawArraysInstanced(gl.POINTS, 0, vertexCount, instanceCount);
  gl.endTransformFeedback();
  gl.disable(gl.RASTERIZER_DISCARD);
  gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
  gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
  gl.bindBuffer(gl.COPY_READ_BUFFER, buffer);
  gl.getBufferSubData(gl.COPY_READ_BUFFER, 0, raw);
  gl.bindBuffer(gl.COPY_READ_BUFFER, null);
  return raw;
}

/**
 * @typedef {object} GpuTimer
 * @property {() => void} begin starts timing the next GL commands (no-op while a query is open)
 * @property {() => void} end
 * @property {() => number | null} poll takes every finished measurement and returns the latest valid one in ms, or
 *   null when there is none
 */

/**
 * @param {WebGL2RenderingContext} gl
 * @returns {GpuTimer | null} null without EXT_disjoint_timer_query_webgl2
 */
export function createGpuTimer(gl) {
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  if (!ext) return null;
  /** @type {WebGLQuery[]} */
  const pending = [];
  /** @type {WebGLQuery | null} */
  let open = null;
  return {
    begin() {
      if (open) return;
      open = gl.createQuery();
      gl.beginQuery(ext.TIME_ELAPSED_EXT, open);
    },
    end() {
      if (!open) return;
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      pending.push(open);
      open = null;
    },
    poll() {
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      let latest = null;
      // Queries finish in order, so the first unfinished one ends the drain.
      while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
        const query = /** @type {WebGLQuery} */ (pending.shift());
        const ns = gl.getQueryParameter(query, gl.QUERY_RESULT);
        gl.deleteQuery(query);
        if (!disjoint) latest = ns / 1e6;
      }
      return latest;
    },
  };
}
