// Glade simulation state: the water grid, the light map, the struct-of-arrays plant pool and the RNG
// (GL grill G1, G3, G9, G10).
// There is one state, which the step operators change in place (GE47).
import { createLightMap } from '../engine/light.mjs';
import { validateParams } from '../params.mjs';
import { RNG_WORDS, seedRng } from './rng.mjs';

/** Pool capacity of a fresh state, in plants. */
export const INITIAL_CAPACITY = 4096;

/**
 * @typedef {object} Grid
 * @property {number} nx cells along arena x
 * @property {number} ny cells along arena y
 * @property {number} h cell size in mm
 * @property {number} x0 arena x_min in mm (grid origin)
 * @property {number} y0 arena y_min in mm (grid origin)
 * @property {Float64Array} density water density per cell in water/m², index iy * nx + ix
 */

/**
 * Plant pool in struct-of-arrays layout; slots [0, count) are live and in ascending `id` order.
 * @typedef {object} PlantPool
 * @property {Float32Array} x position in mm, where the plant was sown (GE46)
 * @property {Float32Array} y position in mm
 * @property {Uint32Array} id birth order, ascending through the pool
 * @property {Uint32Array} seed per-plant randomness
 * @property {Float32Array} rotation heading of the plant about the vertical, rad in [0, 2 pi), from its seed
 * @property {Float32Array} sizeUnit size draw in [-1, 1), from the seed; `size_jitter` scales it into a size
 * @property {import('../engine/plant.mjs').Plant[]} plant the engine plant of each slot; its length is `count`
 * @property {Float64Array} held water drawn from the ground since the plant's last engine step
 * @property {Float64Array} owed s passed since the plant's last engine step
 * @property {Float64Array} water the plant's own store, as of its last engine step
 * @property {Float64Array} need water per s its leaves need, as of its last engine step
 * @property {Uint8Array} alive 1 while the plant has a living leaf, else 0
 * @property {Uint32Array} units the plant's root units, as of its last engine step
 * @property {Int32Array[]} cells of each slot, the ground cells its roots reach, then those one more unit would add;
 *   found by reachCells of plants.mjs, which knows from `foundUnits` and `foundReach` when they are old
 * @property {Int32Array} near how many of `cells` the present units reach
 * @property {Uint32Array} foundUnits units `cells` were found for; 0 before the first time
 * @property {Float64Array} foundReach `reach_mm` they were found for
 */

/**
 * @typedef {object} GladeState
 * @property {Grid} grid
 * @property {import('../engine/light.mjs').LightMap} light holds the blades of every living leaf, each as of its
 *   plant's last engine step
 * @property {PlantPool} plants
 * @property {number} capacity length of every typed pool array
 * @property {number} count live plants
 * @property {number} nextId id of the next plant to spawn
 * @property {number} tick feeds done, which decides whose turn it is to take an engine step
 * @property {Uint32Array} rng sfc32 state (RNG_WORDS words)
 */

/**
 * Bilinear sample: the four nearest cell centres and their weights (sum 1).
 * @typedef {object} Bilinear
 * @property {Int32Array} index four cell indices
 * @property {Float64Array} weight four weights
 */

/** The typed arrays of the pool; the PLAIN_KEYS are plain arrays beside them. */
export const TYPED_KEYS = Object.freeze(/** @type {const} */ (
  ['x', 'y', 'id', 'seed', 'rotation', 'sizeUnit', 'held', 'owed', 'water', 'need', 'alive', 'units', 'near',
    'foundUnits', 'foundReach']));
export const PLAIN_KEYS = Object.freeze(/** @type {const} */ (['plant', 'cells']));

/** @param {number} capacity @returns {PlantPool} */
function allocatePool(capacity) {
  return {
    x: new Float32Array(capacity),
    y: new Float32Array(capacity),
    id: new Uint32Array(capacity),
    seed: new Uint32Array(capacity),
    rotation: new Float32Array(capacity),
    sizeUnit: new Float32Array(capacity),
    plant: [],
    held: new Float64Array(capacity),
    owed: new Float64Array(capacity),
    water: new Float64Array(capacity),
    need: new Float64Array(capacity),
    alive: new Uint8Array(capacity),
    units: new Uint32Array(capacity),
    cells: [],
    near: new Int32Array(capacity),
    foundUnits: new Uint32Array(capacity),
    foundReach: new Float64Array(capacity),
  };
}

/**
 * An empty state for `params` (validated first): zero density, no shade, an empty pool, the RNG seeded from
 * `params.seed`.
 * @param {import('../params.mjs').GladeParams} params
 * @param {import('../params.mjs').Arena} arena
 * @returns {GladeState}
 */
export function createState(params, arena) {
  validateParams(params, arena);
  const { h } = params;
  const nx = (arena.x[1] - arena.x[0]) / h;
  const ny = (arena.y[1] - arena.y[0]) / h;
  return {
    grid: { nx, ny, h, x0: arena.x[0], y0: arena.y[0], density: new Float64Array(nx * ny) },
    light: createLightMap(arena, params.grass.extinction),
    plants: allocatePool(INITIAL_CAPACITY),
    capacity: INITIAL_CAPACITY,
    count: 0,
    nextId: 0,
    tick: 0,
    rng: seedRng(params.seed, new Uint32Array(RNG_WORDS)),
  };
}

/**
 * Grows `state`'s pool by doubling until it holds `needed` plants, keeping slots [0, count). Replaces the pool
 * inside `state` (the object stays the same); a no-op when the capacity already suffices.
 * @param {GladeState} state
 * @param {number} needed
 * @returns {GladeState} `state`
 */
export function ensureCapacity(state, needed) {
  if (!Number.isSafeInteger(needed) || needed < 0) {
    throw new RangeError(`ensureCapacity: needed ${needed} must be a non-negative safe integer`);
  }
  if (needed <= state.capacity) return state;
  let capacity = state.capacity;
  while (capacity < needed) capacity *= 2;
  const plants = allocatePool(capacity);
  for (const key of TYPED_KEYS) plants[key].set(state.plants[key].subarray(0, state.count));
  for (const key of PLAIN_KEYS) plants[key] = state.plants[key];
  state.plants = plants;
  state.capacity = capacity;
  return state;
}

/**
 * Index (iy * nx + ix) of the cell containing (x, y) mm; points on or beyond the arena edge clamp to edge cells.
 * @param {Grid} grid
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
export function cellOf(grid, x, y) {
  const ix = Math.min(grid.nx - 1, Math.max(0, Math.floor((x - grid.x0) / grid.h)));
  const iy = Math.min(grid.ny - 1, Math.max(0, Math.floor((y - grid.y0) / grid.h)));
  return iy * grid.nx + ix;
}

/** @returns {Bilinear} scratch for bilinear() */
export function createBilinear() {
  return { index: new Int32Array(4), weight: new Float64Array(4) };
}

/**
 * Bilinear weights of (x, y) mm over the four nearest cell centres, written into `out`; weights sum to 1
 * and indices stay inside the grid.
 * @param {Grid} grid
 * @param {number} x
 * @param {number} y
 * @param {Bilinear} out scratch from createBilinear(), reused across calls
 * @returns {Bilinear} `out`
 */
export function bilinear(grid, x, y, out) {
  // Position in cell-centre units, clamped so that within half a cell of the edge all weight falls on the
  // edge cell (reflecting boundary). Inlined per axis: this runs per plant per step and must not allocate.
  const { nx, ny, h } = grid;
  const fx = Math.min(nx - 1, Math.max(0, (x - grid.x0) / h - 0.5));
  const fy = Math.min(ny - 1, Math.max(0, (y - grid.y0) / h - 0.5));
  const ix0 = Math.min(Math.floor(fx), Math.max(0, nx - 2));
  const iy0 = Math.min(Math.floor(fy), Math.max(0, ny - 2));
  const ix1 = Math.min(ix0 + 1, nx - 1);
  const iy1 = Math.min(iy0 + 1, ny - 1);
  const tx = ix1 === ix0 ? 0 : fx - ix0;
  const ty = iy1 === iy0 ? 0 : fy - iy0;
  out.index[0] = iy0 * nx + ix0;
  out.index[1] = iy0 * nx + ix1;
  out.index[2] = iy1 * nx + ix0;
  out.index[3] = iy1 * nx + ix1;
  out.weight[0] = (1 - tx) * (1 - ty);
  out.weight[1] = tx * (1 - ty);
  out.weight[2] = (1 - tx) * ty;
  out.weight[3] = tx * ty;
  return out;
}
