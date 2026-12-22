// Glade WebGL2 renderer (BRIEF.md "Rendering"): the context, an optional blocky energy heatmap and, over it on black,
// one instanced draw of the grass in the top-down view.
import { GRASS_WIND } from './grass/field.mjs';
import { createGrassRenderer } from './grass/renderer.mjs';
import { maxModelZ } from './grass/vat-textures.mjs';
import { HEATMAP_FRAGMENT_SHADER, HEATMAP_VERTEX_SHADER } from './shaders.mjs';
import { topDownMatrix } from './view.mjs';

/** Depth range above the tallest upright plant, for leaning ones. */
const LEAN_MARGIN = 1.5;
const DEG = Math.PI / 180;

/** Raised when the browser cannot create a WebGL2 context. */
export class GladeWebGL2Error extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'GladeWebGL2Error';
  }
}

/**
 * @typedef {object} RenderOptions
 * @property {boolean} [heatmap] draw the energy grid under the plants
 */

/**
 * @typedef {object} GladeRenderer
 * @property {(state: import('../sim/state.mjs').GladeState, params: import('../params.mjs').GladeParams,
 *   field: import('./grass/field.mjs').GrassField, time: number, options?: RenderOptions) => void} render draws one
 *   frame; `field` holds the packed instances, `time` (s) drives the sway
 * @property {() => number | null} gpuMs newest GPU time of the grass draw, null until one is measured or without the
 *   timer extension
 * @property {() => void} resize matches the drawing buffer to client size x devicePixelRatio
 * @property {() => void} dispose frees GL resources and listeners
 */

/**
 * @param {import('../params.mjs').Arena} arena
 */
function assertArena(arena) {
  for (const axis of /** @type {const} */ (['x', 'y'])) {
    const range = arena?.[axis];
    if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite) || !(range[1] > range[0])) {
      throw new Error(`createRenderer: arena.${axis} = ${JSON.stringify(range)} must be [min, max] in mm with ` +
        'max > min; pass window.__COBEART_CONFIG__.arena');
    }
  }
}

/**
 * @param {WebGL2RenderingContext} gl
 * @param {number} type
 * @param {string} source
 * @param {string} label
 * @returns {WebGLShader}
 */
function compileShader(gl, type, source, label) {
  const shader = /** @type {WebGLShader} */ (gl.createShader(type));
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Glade renderer: ${label} shader failed to compile (fix render/shaders.mjs):\n${log}`);
  }
  return shader;
}

/**
 * @param {WebGL2RenderingContext} gl
 * @param {string} vertexSource
 * @param {string} fragmentSource
 * @param {string} label
 * @returns {WebGLProgram}
 */
function linkProgram(gl, vertexSource, fragmentSource, label) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexSource, `${label} vertex`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource, `${label} fragment`);
  const program = /** @type {WebGLProgram} */ (gl.createProgram());
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`Glade renderer: ${label} program failed to link (fix render/shaders.mjs):\n${log}`);
  }
  return program;
}

/**
 * Uniform locations of `program` by name; throws when a name is not an active uniform.
 * @template {string} K
 * @param {WebGL2RenderingContext} gl
 * @param {WebGLProgram} program
 * @param {readonly K[]} names
 * @returns {Record<K, WebGLUniformLocation>}
 */
function uniformLocations(gl, program, names) {
  const out = /** @type {Record<K, WebGLUniformLocation>} */ ({});
  for (const name of names) {
    const loc = gl.getUniformLocation(program, name);
    if (loc === null) throw new Error(`Glade renderer: uniform ${name} is not active; check render/shaders.mjs`);
    out[name] = loc;
  }
  return out;
}

/**
 * Creates the Glade renderer on `canvas`. Throws GladeWebGL2Error when WebGL2 is unavailable.
 * @param {HTMLCanvasElement} canvas
 * @param {import('../params.mjs').Arena} arena bounds in mm, from window.__COBEART_CONFIG__.arena
 * @param {import('./grass/vat.mjs').Vat} vat the grass bake
 * @returns {GladeRenderer}
 */
export function createRenderer(canvas, arena, vat) {
  assertArena(arena);
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, depth: true });
  if (!gl) {
    throw new GladeWebGL2Error('Glade renderer: this browser or GPU gives no WebGL2 context; ' +
      'run the world in Electron or a WebGL2-capable browser with hardware acceleration enabled');
  }

  const onContextLost = () => {
    console.error('Glade renderer: the WebGL context was lost; reload the page to restore rendering');
  };
  canvas.addEventListener('webglcontextlost', onContextLost);

  const arenaMinX = arena.x[0];
  const arenaMinY = arena.y[0];
  const arenaSpanX = arena.x[1] - arena.x[0];
  const arenaSpanY = arena.y[1] - arena.y[0];

  /**
   * Throws unless `grid` covers exactly this renderer's arena, so the heatmap cannot misalign with the grass.
   * @param {import('../sim/state.mjs').Grid} grid
   */
  function assertGrid(grid) {
    const { x0, y0, nx, ny, h } = grid;
    if (x0 !== arenaMinX || y0 !== arenaMinY || nx * h !== arenaSpanX || ny * h !== arenaSpanY) {
      throw new Error(`renderer: state.grid (origin (${x0}, ${y0}) mm, ${nx}x${ny} cells of ${h} mm) does not ` +
        `cover the renderer arena (x [${arena.x[0]}, ${arena.x[1]}], y [${arena.y[0]}, ${arena.y[1]}] mm); ` +
        'build the state and the renderer from the same arena');
    }
  }

  const grass = createGrassRenderer(gl, vat);
  const modelHeightMm = maxModelZ(vat) * 1000;
  /** @type {import('./grass/renderer.mjs').GrassDrawUniforms} */
  const uniforms = {
    viewProj: new Float32Array(16),
    time: 0,
    speedRef: GRASS_WIND.speed_ref_mps,
    leafBend: GRASS_WIND.leaf_bend_deg * DEG,
    leafSwayHz: GRASS_WIND.leaf_sway_hz,
    flutter: GRASS_WIND.flutter_deg * DEG,
    flutterHz: GRASS_WIND.flutter_hz,
    flip: [GRASS_WIND.flip_start_mps, GRASS_WIND.flip_end_mps],
    dryWindResponse: GRASS_WIND.dry_wind_response,
  };
  let zMaxMm = 0;
  /** @type {number | null} */
  let gpuMs = null;

  // Heatmap program; the full-screen triangle comes from gl_VertexID, so its VAO has no attributes.
  const heatProgram = linkProgram(gl, HEATMAP_VERTEX_SHADER, HEATMAP_FRAGMENT_SHADER, 'heatmap');
  const heatU = uniformLocations(gl, heatProgram, /** @type {const} */ (['u_density', 'u_eCap']));
  const heatVao = /** @type {WebGLVertexArrayObject} */ (gl.createVertexArray());

  let disposed = false;

  function assertLive() {
    if (disposed) throw new Error('Glade renderer: renderer disposed; create a new one with createRenderer');
  }

  // Heatmap texture: R32F, NEAREST, sized to the grid; staging reallocated only when nx * ny changes.
  /** @type {WebGLTexture | null} */
  let densityTexture = null;
  let densityNx = 0;
  let densityNy = 0;
  /** @type {Float32Array} Float32 copy of grid.density for upload */
  let densityStaging = new Float32Array(0);

  /** @param {import('../sim/state.mjs').Grid} grid */
  function uploadDensity(grid) {
    const { nx, ny, density } = grid;
    if (nx * ny !== densityStaging.length) densityStaging = new Float32Array(nx * ny);
    densityStaging.set(density);
    gl.activeTexture(gl.TEXTURE1);
    if (nx !== densityNx || ny !== densityNy || !densityTexture) {
      if (densityTexture) gl.deleteTexture(densityTexture);
      densityTexture = /** @type {WebGLTexture} */ (gl.createTexture());
      gl.bindTexture(gl.TEXTURE_2D, densityTexture);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, nx, ny);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      densityNx = nx;
      densityNy = ny;
    } else {
      gl.bindTexture(gl.TEXTURE_2D, densityTexture);
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    // Row iy of the data is texture row t = iy, so t follows arena y like the grass placement.
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, nx, ny, gl.RED, gl.FLOAT, densityStaging);
  }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
  }

  /** @type {GladeRenderer['render']} */
  function render(state, params, field, time, { heatmap = false } = {}) {
    assertLive();
    assertGrid(state.grid);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    if (heatmap) {
      uploadDensity(state.grid);
      // Without the depth test nothing writes depth, so the grass draws over the whole heatmap.
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.useProgram(heatProgram);
      gl.uniform1i(heatU.u_density, 1);
      gl.uniform1f(heatU.u_eCap, params.E_cap);
      gl.bindVertexArray(heatVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindVertexArray(null);
    }

    const nextZMaxMm = modelHeightMm * params.plant_scale * (1 + params.size_jitter) * LEAN_MARGIN;
    if (nextZMaxMm !== zMaxMm) {
      zMaxMm = nextZMaxMm;
      uniforms.viewProj = topDownMatrix(arena, 1, zMaxMm);
    }
    uniforms.time = time;
    grass.gpuTimer?.begin();
    grass.draw(field.instances, field.count, uniforms);
    grass.gpuTimer?.end();
    gpuMs = grass.gpuTimer?.poll() ?? gpuMs;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextlost', onContextLost);
    grass.dispose();
    gl.deleteProgram(heatProgram);
    gl.deleteVertexArray(heatVao);
    if (densityTexture) gl.deleteTexture(densityTexture);
    densityTexture = null;
  }

  resize();
  return { render, gpuMs: () => gpuMs, resize, dispose };
}
