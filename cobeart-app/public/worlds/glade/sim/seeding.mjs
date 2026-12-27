// Glade seeds: the plants' own and the automatic ones, where they find room, and how a plant enters the pool
// (BRIEF.md section 4). Operators change the state they are handed in place.
import { createPlant } from '../engine/plant.mjs';
import { hasRipeSeed, leastPaid, paidForSeed, releaseSeed } from '../engine/seeds.mjs';
import { reproduces } from '../engine/species.mjs';
import { KINDS } from '../species/index.mjs';
import { dueGroup, engineInterval } from './plants.mjs';
import { nextFloat, nextU32, seedRng } from './rng.mjs';
import { cellArea, cellOf, ensureCapacity } from './state.mjs';

/**
 * Xored into a plant's seed for its placement draws. The engine plant seeds its own stream with the bare seed, so
 * sharing it would tie the rotation to the main shoot's azimuth.
 */
const PLACEMENT_STREAM = 0x5f356495;
/** Draws are cut to this many steps, so that none rounds up to the open end of its range as a Float32. */
const PLACEMENT_STEPS = 2 ** 24;

/**
 * @param {number} rotationDraw in [0, 1)
 * @param {number} sizeDraw in [0, 1)
 * @returns {{ rotation: number, sizeUnit: number }} `rotation` in rad in [0, 2 pi), `sizeUnit` in [-1, 1), both also
 *   as Float32
 */
export function placementFromDraws(rotationDraw, sizeDraw) {
  const cut = (draw) => Math.floor(draw * PLACEMENT_STEPS) / PLACEMENT_STEPS;
  return { rotation: cut(rotationDraw) * 2 * Math.PI, sizeUnit: 2 * cut(sizeDraw) - 1 };
}

/**
 * How a plant stands, from its seed alone.
 * @param {number} seed uint32
 * @returns {{ rotation: number, sizeUnit: number }} `rotation` in rad in [0, 2 pi), `sizeUnit` in [-1, 1)
 */
export function plantPlacement(seed) {
  const rng = seedRng((seed ^ PLACEMENT_STREAM) >>> 0);
  return placementFromDraws(nextFloat(rng, rng), nextFloat(rng, rng));
}

/**
 * Per-module scratch (G13). The index chains the pool slots of each cell, by their stored Float32 positions. Plants
 * never move and slots shift only when one is removed, so it is kept from call to call: a search first enters the
 * plants appended since the last one, or all of them after a removal. The scratch therefore belongs to one state for
 * its whole life.
 * @typedef {object} SeedScratch
 * @property {import('./state.mjs').GladeState} state whose plants the index holds
 * @property {number} nx grid shape of that state
 * @property {number} ny
 * @property {number} indexed slots [0, indexed) are in the index
 * @property {number} removed plants the state had lost when the index was started; -1 before the first time
 * @property {Int32Array} first per cell: a pool slot in it, or -1
 * @property {Int32Array} next per pool slot: another slot in its cell, or -1; at least `indexed` long
 */

/**
 * @param {import('./state.mjs').GladeState} state the one it serves; the index grows later with the pool
 * @returns {SeedScratch}
 */
export function createSeedScratch(state) {
  const { grid, capacity } = state;
  return {
    state,
    nx: grid.nx,
    ny: grid.ny,
    indexed: 0,
    removed: -1,
    first: new Int32Array(grid.nx * grid.ny),
    next: new Int32Array(capacity),
  };
}

/** Puts the plant in slot `i` into the index. */
function enterIndex({ grid, plants, capacity }, scratch, i) {
  if (i >= scratch.next.length) {
    const longer = new Int32Array(capacity);
    longer.set(scratch.next);
    scratch.next = longer;
  }
  const c = cellOf(grid, plants.x[i], plants.y[i]);
  scratch.next[i] = scratch.first[c];
  scratch.first[c] = i;
}

/** Brings the index up to the plants of the pool. */
function updateIndex(state, scratch) {
  // Every append raises nextId and count alike, so the difference changes exactly when plants are removed.
  const removed = state.nextId - state.count;
  if (scratch.removed !== removed) {
    scratch.first.fill(-1);
    scratch.indexed = 0;
    scratch.removed = removed;
  }
  for (; scratch.indexed < state.count; scratch.indexed++) enterIndex(state, scratch, scratch.indexed);
}

/** Throws if the scratch was built for another state. */
function checkScratch(state, scratch) {
  if (scratch.state === state) return;
  const { grid: { nx, ny } } = state;
  const why = scratch.nx !== nx || scratch.ny !== ny
    ? `for a ${scratch.nx}x${scratch.ny} grid but the grid is ${nx}x${ny}`
    : 'for another state';
  throw new Error(`the seed scratch was built ${why}; build one with createSeedScratch(state) for the state it serves`);
}

/**
 * True when a plant at (px, py) mm in cell `cell` is closer than `spacing` to any plant of the pool. Searches
 * `max(1, ceil(spacing / h))` cells each way, which covers every closer position.
 * @param {import('./state.mjs').GladeState} state
 * @param {SeedScratch} scratch
 * @param {number} cell
 * @param {number} px
 * @param {number} py
 * @param {number} spacing mm
 * @returns {boolean}
 */
function tooClose(state, scratch, cell, px, py, spacing) {
  updateIndex(state, scratch);
  const { grid: { nx, ny, h }, plants: { x, y } } = state;
  const { first, next } = scratch;
  const limit = spacing * spacing;
  const reach = Math.max(1, Math.ceil(spacing / h));
  const ix = cell % nx;
  const iy = (cell - ix) / nx;
  for (let jy = Math.max(0, iy - reach); jy <= Math.min(ny - 1, iy + reach); jy++) {
    for (let jx = Math.max(0, ix - reach); jx <= Math.min(nx - 1, ix + reach); jx++) {
      for (let j = first[jy * nx + jx]; j >= 0; j = next[j]) {
        const dx = x[j] - px;
        const dy = y[j] - py;
        if (dx * dx + dy * dy < limit) return true;
      }
    }
  }
  return false;
}

/**
 * Appends a seedling of a species at (x, y) mm, growing the pool if it is full, which replaces the pool's arrays. Takes
 * nothing from the ground.
 * @param {import('./state.mjs').GladeState} state
 * @param {readonly import('../engine/species.mjs').Species[]} speciesList indexed by the `kind` of a plant
 * @param {number} kind index of its species
 * @param {number} x mm
 * @param {number} y mm
 * @param {number} seed uint32
 * @param {number | null} [paid] energy its parent paid for it, as for createPlant
 * @returns {number} the new plant's slot
 */
export function appendPlant(state, speciesList, kind, x, y, seed, paid = null) {
  const species = speciesList[kind];
  if (species === undefined) {
    throw new RangeError(`appendPlant: kind is ${kind}; give an index into the ${speciesList.length} species`);
  }
  const i = state.count;
  ensureCapacity(state, i + 1);
  const pool = state.plants;
  const plant = createPlant(species, seed, paid);
  pool.x[i] = x;
  pool.y[i] = y;
  pool.id[i] = state.nextId;
  pool.seed[i] = seed;
  pool.kind[i] = kind;
  const { rotation, sizeUnit } = plantPlacement(seed);
  pool.rotation[i] = rotation;
  pool.sizeUnit[i] = sizeUnit;
  pool.plant[i] = plant;
  pool.owed[i] = 0;
  // The slot may have held another plant, whose cells these are not.
  pool.foundUnits[i] = 0;
  state.nextId++;
  state.count = i + 1;
  return i;
}

/**
 * Whether a seed at (px, py) mm in cell `cell` can take root: on ground above water_spawn_min that can pay the water a
 * seedling starts with, and no closer than min_spacing_mm to another plant.
 */
function hasRoom(state, params, species, scratch, cell, px, py) {
  const rho = state.grid.density[cell];
  return rho > params.water_spawn_min && rho >= species.seedling.water / cellArea(state.grid) &&
    !tooClose(state, scratch, cell, px, py, params.min_spacing_mm);
}

/**
 * Roots a seed where hasRoom found room: the cell pays its water, and its plant is appended with nextId and a seed
 * drawn from the state's stream. `paid` as for createPlant.
 */
function takeRoot(state, speciesList, kind, cell, px, py, paid) {
  state.grid.density[cell] -= speciesList[kind].seedling.water / cellArea(state.grid);
  appendPlant(state, speciesList, kind, px, py, nextU32(state.rng, state.rng), paid);
}

/**
 * The plants' own seeds (GM15, GM33): each plant that took its engine step in this simulation step and holds a ripe
 * seed tries one place, uniform over the disc of `seeds.range_mm` around it, in slot order. The two draws of a try come
 * from the state's stream. A seed that lands in the arena and finds room leaves its parent, whose payment the seedling
 * holds in full (GM32), and grows into a plant of its parent's species. At any other try the seed stays and nothing is
 * lost, unless the species has `reproduction`: its plants send their seeds out blindly, and such a seed is lost with
 * its energy (GF10). A seed whose energy no longer pays for a seedling, as the species has become dearer since its
 * first payment, is lost the same way without a try.
 * Follows `feed`. Writes `state` and `scratch`.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../params.mjs').GladeParams} params
 * @param {readonly import('../engine/species.mjs').Species[]} speciesList indexed by the `kind` of a plant
 * @param {SeedScratch} scratch
 * @returns {{ sown: number, energyLost: number }} plants sown, and the energy of the lost seeds, which belongs in the
 *   books of the step
 */
export function sow(state, params, speciesList, scratch) {
  checkScratch(state, scratch);
  let energyLost = 0;
  const { grid, rng } = state;
  const { nx, ny, h, x0, y0 } = grid;
  const n = engineInterval(params.dt);
  const due = dueGroup(state.tick, n);
  const parents = state.count;
  for (let i = 0; i < parents; i++) {
    if (state.plants.id[i] % n !== due) continue;
    const parent = state.plants.plant[i];
    const kind = state.plants.kind[i];
    const species = speciesList[kind];
    if (species.seeds.worth === 0 || !hasRipeSeed(parent)) continue;
    if (paidForSeed(parent) < leastPaid(species)) {
      energyLost += releaseSeed(parent);
      continue;
    }
    // The root makes the places uniform over the area.
    const distance = species.seeds.range_mm * Math.sqrt(nextFloat(rng, rng));
    const angle = 2 * Math.PI * nextFloat(rng, rng);
    const px = Math.fround(state.plants.x[i] + distance * Math.cos(angle));
    const py = Math.fround(state.plants.y[i] + distance * Math.sin(angle));
    // cellOf would move a seed from outside into an edge cell.
    const isInside = px >= x0 && py >= y0 && px < x0 + nx * h && py < y0 + ny * h;
    const cell = isInside ? cellOf(grid, px, py) : -1;
    if (isInside && hasRoom(state, params, species, scratch, cell, px, py)) {
      takeRoot(state, speciesList, kind, cell, px, py, releaseSeed(parent));
    } else if (reproduces(species)) {
      energyLost += releaseSeed(parent);
    }
  }
  return { sown: state.count - parents, energyLost };
}

/**
 * The species of an automatic seed (GF2, GF52): the flowers' at a chance of `share`, else the grass. Draws from `rng`
 * only if both are possible.
 * @param {number} share 0 to 1
 * @param {Uint32Array} rng the state's stream
 * @returns {number} its kind
 */
function drawKind(share, rng) {
  if (share <= 0) return KINDS.grass;
  return share >= 1 || nextFloat(rng, rng) < share ? KINDS.stock : KINDS.grass;
}

/**
 * Automatic seeds (BRIEF.md section 4, G17), which have no parent: cells in index order; a cell above water_spawn_min
 * draws one float against p = 1 - exp(-lambda * h² * dt), with lambda ramping linearly to lambda_max at water_cap. A
 * hit draws a uniform position in the cell, then its species by `flower_share`, and takes root if there is room. Writes
 * `state` and `scratch`.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../params.mjs').GladeParams} params
 * @param {readonly import('../engine/species.mjs').Species[]} speciesList indexed by the `kind` of a plant
 * @param {SeedScratch} scratch
 * @returns {number} plants spawned
 */
export function spawn(state, params, speciesList, scratch) {
  checkScratch(state, scratch);
  const { grid, rng } = state;
  const { nx, ny, h, x0, y0, density } = grid;
  const cells = nx * ny;
  const area = cellArea(grid);
  const { water_spawn_min: spawnMin, water_cap: cap, lambda_max: lambdaMax, flower_share: share, dt } = params;
  const chance = (lambda) => 1 - Math.exp(-lambda * area * dt);
  const highest = chance(lambdaMax);
  const before = state.count;
  for (let c = 0; c < cells; c++) {
    const rho = density[c];
    if (!(rho > spawnMin)) continue;
    // Few draws are below even the highest chance, and the exponential is slow.
    const draw = nextFloat(rng, rng);
    if (draw >= highest || draw >= chance(lambdaMax * Math.min(1, (rho - spawnMin) / (cap - spawnMin)))) continue;
    const ix = c % nx;
    const iy = (c - ix) / nx;
    const px = Math.fround(x0 + (ix + nextFloat(rng, rng)) * h);
    const py = Math.fround(y0 + (iy + nextFloat(rng, rng)) * h);
    // Float32 rounding can push a position onto the next cell's edge; the stored value must stay in this cell.
    if (cellOf(grid, px, py) !== c) continue;
    const kind = drawKind(share, rng);
    if (hasRoom(state, params, speciesList[kind], scratch, c, px, py)) {
      takeRoot(state, speciesList, kind, c, px, py, null);
    }
  }
  return state.count - before;
}
