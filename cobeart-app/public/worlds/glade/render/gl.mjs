// Shader compile and program link shared by the Glade renderers.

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
