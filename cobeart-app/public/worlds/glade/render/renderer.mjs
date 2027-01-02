// Glade WebGL2 renderer (BRIEF.md "Rendering"): the context and the instanced draws of the plants' organs in the
// top-down view on black, optionally over a blocky view of the ground water; or, alone, a view of the light on the
// floor.
import { COLUMN_MM, groundLight } from '../engine/light.mjs';
import { createDataTexture, createGpuTimer, linkProgram } from './gl.mjs';
import { PLANT_WIND, windUniforms } from './wind.mjs';
import { hasRecords } from './organ/part-groups.mjs';
import { partShape } from './organ/part-layout.mjs';
import { createPlantData } from './organ/plant-data.mjs';
import { createPlantRenderer, drawPlants } from './organ/plant-renderer.mjs';
import { LIGHT_FRAGMENT_SHADER, SCREEN_VERTEX_SHADER, WATER_FRAGMENT_SHADER } from './shaders.mjs';
import { topDownMatrix } from './view.mjs';

/** Raised when the browser cannot create a WebGL2 context. */
export class GladeWebGL2Error extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'GladeWebGL2Error';
  }
}

/**
 * What shows of the ground: nothing, its water under the plants, or the light that reaches it, without the plants.
 * @typedef {'none' | 'water' | 'light'} GroundView
 */

/**
 * @typedef {object} RenderOptions
 * @property {GroundView} [view]
 */

/**
 * @typedef {object} GladeRenderer
 * @property {(state: import('../sim/state.mjs').GladeState, params: import('../params.mjs').GladeParams,
 *   speciesList: readonly import('../engine/species.mjs').Species[], field: import('./field.mjs').MeadowField,
 *   time: number, options?: RenderOptions) => void} render draws one frame of the plants of all species; `field` holds
 *   the packed plant table and records, `time` (s) drives the sway
 * @property {number} maxTextureSize what createMeadowField needs
 * @property {() => number | null} gpuMs newest GPU time of drawing the plants, null until one is measured, while they
 *   are not drawn or without the timer extension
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
 * @param {Readonly<Record<string, import('./organ/species-look.mjs').SpeciesAssets>>} assets by name of the species
 * @returns {GladeRenderer}
 */
export function createRenderer(canvas, arena, assets) {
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
   * Throws unless `grid` covers exactly this renderer's arena, so the water view cannot misalign with the grass.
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

  /**
   * Throws unless `map` has the columns of this renderer's arena.
   * @param {import('../engine/light.mjs').LightMap} map
   */
  function assertLightMap({ nx, ny, x0, y0 }) {
    if (x0 !== arenaMinX || y0 !== arenaMinY || nx !== Math.ceil(arenaSpanX / COLUMN_MM) ||
        ny !== Math.ceil(arenaSpanY / COLUMN_MM)) {
      throw new Error(`renderer: state.light (origin (${x0}, ${y0}) mm, ${nx}x${ny} columns) does not cover the ` +
        `renderer arena (x [${arena.x}], y [${arena.y}] mm) in ${COLUMN_MM} mm columns; ` +
        'build the state and the renderer from the same arena');
    }
  }

  const data = createPlantData(gl);
  // All species from the start, so that the first plant of one does not stall a frame.
  const plants = Object.fromEntries(Object.entries(assets).map(([name, own]) =>
    [name, createPlantRenderer(gl, own, data)]));
  const gpuTimer = createGpuTimer(gl);
  /** @type {import('./organ/plant-renderer.mjs').PlantUniforms} */
  const uniforms = {
    viewProj: new Float32Array(16),
    time: 0,
    ...windUniforms(PLANT_WIND),
  };
  let zMaxMm = 0;
  /** @type {number | null} */
  let gpuMs = null;

  // The ground views; the full-screen triangle comes from gl_VertexID, so their VAO has no attributes.
  const waterProgram = linkProgram(gl,
    { vertex: SCREEN_VERTEX_SHADER, fragment: WATER_FRAGMENT_SHADER, label: 'Glade renderer: water view' });
  const waterU = uniformLocations(gl, waterProgram, /** @type {const} */ (['u_cells', 'u_cover', 'u_waterCap']));
  const lightProgram = linkProgram(gl,
    { vertex: SCREEN_VERTEX_SHADER, fragment: LIGHT_FRAGMENT_SHADER, label: 'Glade renderer: light view' });
  const lightU = uniformLocations(gl, lightProgram, /** @type {const} */ (['u_cells', 'u_cover']));
  const screenVao = /** @type {WebGLVertexArrayObject} */ (gl.createVertexArray());

  let disposed = false;

  function assertLive() {
    if (disposed) throw new Error('Glade renderer: renderer disposed; create a new one with createRenderer');
  }

  // The texture of the ground view shown: R32F, NEAREST, one texel per cell of its grid.
  /** @type {WebGLTexture | null} */
  let cellTexture = null;
  let cellNx = 0;
  let cellNy = 0;
  /** @type {Float32Array} what is uploaded */
  let cells = new Float32Array(0);

  /** @returns {Float32Array} room for nx * ny values, reallocated only when that number changes */
  function cellStaging(nx, ny) {
    if (nx * ny !== cells.length) cells = new Float32Array(nx * ny);
    return cells;
  }

  /**
   * Uploads the staged values and fills the screen with them through `program`, which must be in use.
   * @param {{u_cells: WebGLUniformLocation, u_cover: WebGLUniformLocation}} u
   * @param {number} nx
   * @param {number} ny
   * @param {number} cellMm side of a cell
   */
  function drawCells(u, nx, ny, cellMm) {
    gl.activeTexture(gl.TEXTURE1);
    if (nx !== cellNx || ny !== cellNy || !cellTexture) {
      if (cellTexture) gl.deleteTexture(cellTexture);
      cellTexture = createDataTexture(gl, 1, gl.TEXTURE_2D);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R32F, nx, ny);
      cellNx = nx;
      cellNy = ny;
    } else {
      gl.bindTexture(gl.TEXTURE_2D, cellTexture);
    }
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    // Row iy of the data is texture row t = iy, so t follows arena y like the grass placement.
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, nx, ny, gl.RED, gl.FLOAT, cells);
    gl.uniform1i(u.u_cells, 1);
    gl.uniform2f(u.u_cover, arenaSpanX / (nx * cellMm), arenaSpanY / (ny * cellMm));
    // Without the depth test nothing writes depth, so the grass draws over the whole view.
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(screenVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  /**
   * @param {import('../sim/state.mjs').Grid} grid
   * @param {number} waterCap water/m²
   */
  function drawWater({ nx, ny, h, density }, waterCap) {
    cellStaging(nx, ny).set(density);
    gl.useProgram(waterProgram);
    gl.uniform1f(waterU.u_waterCap, waterCap);
    drawCells(waterU, nx, ny, h);
  }

  /** @param {import('../engine/light.mjs').LightMap} map */
  function drawLight(map) {
    groundLight(map, cellStaging(map.nx, map.ny));
    gl.useProgram(lightProgram);
    drawCells(lightU, map.nx, map.ny, COLUMN_MM);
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
  function render(state, params, speciesList, field, time, { view = 'none' } = {}) {
    assertLive();
    assertGrid(state.grid);
    assertLightMap(state.light);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    if (view === 'light') {
      drawLight(state.light);
      // Measurements of earlier draws still arrive: take and discard them, so none shows up as current.
      gpuTimer?.poll();
      gpuMs = null;
      return;
    }
    if (view === 'water') drawWater(state.grid, params.water_cap);

    if (field.heightMm !== zMaxMm) {
      zMaxMm = field.heightMm;
      uniforms.viewProj = topDownMatrix(arena, 1, zMaxMm);
    }
    uniforms.time = time;
    data.setPlants(field.table);
    const drawn = speciesList.flatMap((species, kind) => {
      const { groups } = field.records[kind];
      return hasRecords(groups) ? [{ renderer: plants[species.name], shape: partShape(species), groups }] : [];
    });
    for (const { renderer, groups } of drawn) renderer.setGroups(groups);
    gpuTimer?.begin();
    drawPlants(drawn, uniforms);
    gpuTimer?.end();
    gpuMs = gpuTimer?.poll() ?? gpuMs;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    canvas.removeEventListener('webglcontextlost', onContextLost);
    for (const plant of Object.values(plants)) plant.dispose();
    data.dispose();
    gl.deleteProgram(waterProgram);
    gl.deleteProgram(lightProgram);
    gl.deleteVertexArray(screenVao);
    if (cellTexture) gl.deleteTexture(cellTexture);
    cellTexture = null;
  }

  resize();
  return { render, maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE), gpuMs: () => gpuMs, resize, dispose };
}
