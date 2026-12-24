// Glade plants: feeding, engine steps, removal and spawning (BRIEF.md sections 3, 4). Operators change the state they
// are handed in place.
import { createPlant, livingSize, stepPlant } from '../engine/plant.mjs';
import { nextFloat, nextU32, seedRng } from './rng.mjs';
import { TYPED_KEYS, bilinear, cellOf, createBilinear, ensureCapacity } from './state.mjs';

/** Engine steps a plant takes per second, rounded to a whole number of simulation steps. */
export const PLANT_STEPS_PER_S = 6;

/**
 * Xored into a plant's seed for its placement draws. The engine plant seeds its own stream with the bare seed, so
 * sharing it would tie the rotation to the main shoot's azimuth.
 */
const PLACEMENT_STREAM = 0x5f356495;
/** Draws are cut to this many steps, so that none rounds up to the open end of its range as a Float32. */
const PLACEMENT_STEPS = 2 ** 24;

/**
 * How a plant stands, from its seed alone.
 * @param {number} seed uint32
 * @returns {{ rotation: number, sizeUnit: number }} `rotation` in rad in [0, 2 pi), `sizeUnit` in [-1, 1)
 */
export function plantPlacement(seed) {
  const rng = seedRng((seed ^ PLACEMENT_STREAM) >>> 0);
  const draw = () => Math.floor(nextFloat(rng, rng) * PLACEMENT_STEPS) / PLACEMENT_STEPS;
  return { rotation: draw() * 2 * Math.PI, sizeUnit: 2 * draw() - 1 };
}

/**
 * Per-module scratch (G13). The bucket index lists the pool slots per cell (counting sort of the stored Float32
 * positions); `spawned` holds the slot of the plant a cell spawned this step, or -1. `upkeepDrawn` carries what each
 * plant drew for upkeep from feed's first pass to its second.
 * @typedef {object} PlantScratch
 * @property {number} nx grid shape the scratch was built for
 * @property {number} ny
 * @property {import('./state.mjs').Bilinear} bil
 * @property {Int32Array} cellStart bucket offsets into cellItems, length nx * ny + 1
 * @property {Int32Array} cellItems pool slots grouped by cell, length >= the pool capacity
 * @property {Int32Array} plantCell cell of each pool slot while building the index, same length as cellItems
 * @property {Int32Array} spawned per cell: the pool slot spawned there this step, or -1
 * @property {Float64Array} upkeepDrawn per pool slot: E
 */

/**
 * @param {import('./state.mjs').Grid} grid
 * @param {number} capacity pool capacity to size the bucket index for (grows later with the pool)
 * @returns {PlantScratch}
 */
export function createPlantScratch(grid, capacity) {
  if (!Number.isSafeInteger(capacity) || capacity < 0) {
    throw new RangeError(`createPlantScratch: capacity ${capacity} must be a non-negative integer (state.capacity)`);
  }
  const cells = grid.nx * grid.ny;
  return {
    nx: grid.nx,
    ny: grid.ny,
    bil: createBilinear(),
    cellStart: new Int32Array(cells + 1),
    cellItems: new Int32Array(capacity),
    plantCell: new Int32Array(capacity),
    spawned: new Int32Array(cells),
    upkeepDrawn: new Float64Array(capacity),
  };
}

/**
 * Simulation steps between two engine steps of a plant.
 * @param {number} dt s
 * @returns {number}
 */
export const engineInterval = (dt) => Math.max(1, Math.round(1 / (PLANT_STEPS_PER_S * dt)));

/**
 * Time between two engine steps of a plant.
 * @param {number} dt s
 * @returns {number} s
 */
export const engineIntervalS = (dt) => engineInterval(dt) * dt;

/** @param {import('./state.mjs').Grid} grid @returns {number} cell area in m² */
const cellArea = (grid) => (grid.h * grid.h) / 1e6;

/**
 * Bilinear withdrawal (G12): cell i is asked for w_i * amount and gives min(ask, its water); a short cell is not
 * made up by the others. Writes `grid.density`.
 * @param {import('./state.mjs').Grid} grid
 * @param {number} x mm
 * @param {number} y mm
 * @param {number} amount water requested
 * @param {import('./state.mjs').Bilinear} bil scratch from createBilinear()
 * @returns {number} water taken, at most `amount`
 */
export function drawAt(grid, x, y, amount, bil) {
  bilinear(grid, x, y, bil);
  const area = cellArea(grid);
  const density = grid.density;
  let taken = 0;
  for (let k = 0; k < 4; k++) {
    const w = bil.weight[k];
    if (w <= 0) continue;
    const c = bil.index[k];
    const ask = w * amount;
    const available = density[c] * area;
    if (ask >= available) {
      taken += available;
      density[c] = 0;
    } else {
      taken += ask;
      density[c] -= ask / area;
    }
  }
  return taken;
}

/**
 * The two draws of one simulation step (GE48), each oldest first: the upkeep of every plant's living leaves, then what
 * fills its estimated reserve, together at most `absorb_max * dt`. A dead plant (no living leaf) draws nothing. What
 * is drawn is held for the plant.
 * @param {import('./state.mjs').GladeState} state
 * @param {number} dt s
 * @param {import('../engine/species.mjs').Species} species
 * @param {PlantScratch} scratch
 */
function draw(state, dt, species, scratch) {
  const { grid, count } = state;
  const { x, y, held, size, reserve } = state.plants;
  if (scratch.upkeepDrawn.length < state.capacity) scratch.upkeepDrawn = new Float64Array(state.capacity);
  const { upkeepDrawn, bil } = scratch;
  const upkeep = species.organs.leaf.upkeep[0] * dt;
  const absorb = species.absorb_max[0] * dt;
  const reserveMax = species.reserve_max[0];

  for (let i = 0; i < count; i++) {
    if (size[i] === 0) continue;
    const taken = drawAt(grid, x[i], y[i], Math.min(upkeep * size[i], absorb), bil);
    upkeepDrawn[i] = taken;
    held[i] += taken;
  }
  for (let i = 0; i < count; i++) {
    if (size[i] === 0) continue;
    const need = upkeep * size[i];
    const ask = Math.min(absorb - Math.min(need, absorb), reserveMax - reserve[i]);
    const taken = ask > 0 ? drawAt(grid, x[i], y[i], ask, bil) : 0;
    held[i] += taken;
    reserve[i] = Math.max(0, reserve[i] + upkeepDrawn[i] + taken - need);
  }
}

/**
 * Gives every plant whose turn it is its engine step, with the energy held for it and the time it is owed.
 * @param {import('./state.mjs').GladeState} state
 * @param {number} dt s
 * @param {import('../engine/species.mjs').Species} species
 * @returns {number} E consumed by the plants
 */
function stepDue(state, dt, species) {
  const { plant, id, held, owed, size, reserve } = state.plants;
  const n = engineInterval(dt);
  let consumed = 0;
  for (let i = 0; i < state.count; i++) {
    owed[i] += dt;
    if ((id[i] + state.tick) % n !== 0) continue;
    consumed += stepPlant(plant[i], species, [held[i]], owed[i]).consumed[0];
    held[i] = 0;
    owed[i] = 0;
    size[i] = livingSize(plant[i]);
    reserve[i] = plant[i].reserve[0];
  }
  return consumed;
}

/** Drops the plants that are gone, keeping the order of the others. */
function removeGone(state) {
  const pool = state.plants;
  const { plant } = pool;
  let write = 0;
  for (let i = 0; i < state.count; i++) {
    if (plant[i].gone) continue;
    if (write !== i) {
      for (const key of TYPED_KEYS) pool[key][write] = pool[key][i];
      plant[write] = plant[i];
    }
    write++;
  }
  // The dropped plants must not stay referenced.
  plant.length = write;
  state.count = write;
}

/**
 * One step of feeding: the draws, the engine steps that are due (every plant takes one each `engineInterval(dt)`
 * steps, staggered by `id`), then the removal of gone plants. Advances `state.tick`.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../params.mjs').GladeParams} params
 * @param {import('../engine/species.mjs').Species} species
 * @param {PlantScratch} scratch
 * @returns {number} E that left the system
 */
export function feed(state, params, species, scratch) {
  state.tick++;
  draw(state, params.dt, species, scratch);
  const consumed = stepDue(state, params.dt, species);
  removeGone(state);
  return consumed;
}

/**
 * Rebuilds the cell-to-slot bucket index from the stored positions of the live pool and clears `spawned`,
 * growing the index arrays to the pool capacity first.
 * @param {import('./state.mjs').GladeState} state
 * @param {PlantScratch} scratch
 */
function buildBuckets(state, scratch) {
  const { grid, plants, count } = state;
  if (scratch.cellItems.length < state.capacity) {
    scratch.cellItems = new Int32Array(state.capacity);
    scratch.plantCell = new Int32Array(state.capacity);
  }
  const { cellStart, cellItems, plantCell, spawned } = scratch;
  const cells = grid.nx * grid.ny;
  cellStart.fill(0);
  spawned.fill(-1);
  for (let i = 0; i < count; i++) {
    const c = cellOf(grid, plants.x[i], plants.y[i]);
    plantCell[i] = c;
    cellStart[c + 1]++;
  }
  for (let c = 0; c < cells; c++) cellStart[c + 1] += cellStart[c];
  // Each bucket's start doubles as its fill cursor; afterwards every start sits at the next bucket's start, so
  // shifting the array right by one restores the offsets.
  for (let i = 0; i < count; i++) cellItems[cellStart[plantCell[i]]++] = i;
  for (let c = cells; c > 0; c--) cellStart[c] = cellStart[c - 1];
  cellStart[0] = 0;
}

/**
 * True when a plant at (px, py) mm is closer than `spacing` to any plant, including plants spawned earlier in this
 * step. Searches `max(1, ceil(spacing / h))` cells each way from cell (ix, iy), which covers every closer position.
 * @param {import('./state.mjs').GladeState} state
 * @param {PlantScratch} scratch
 * @param {number} ix
 * @param {number} iy
 * @param {number} px
 * @param {number} py
 * @param {number} spacing mm
 * @returns {boolean}
 */
function tooClose(state, scratch, ix, iy, px, py, spacing) {
  const { grid, plants } = state;
  const { nx, ny } = grid;
  const { cellStart, cellItems, spawned } = scratch;
  const limit = spacing * spacing;
  const reach = Math.max(1, Math.ceil(spacing / grid.h));
  for (let jy = Math.max(0, iy - reach); jy <= Math.min(ny - 1, iy + reach); jy++) {
    for (let jx = Math.max(0, ix - reach); jx <= Math.min(nx - 1, ix + reach); jx++) {
      const c = jy * nx + jx;
      for (let k = cellStart[c]; k < cellStart[c + 1]; k++) {
        const j = cellItems[k];
        const dx = plants.x[j] - px;
        const dy = plants.y[j] - py;
        if (dx * dx + dy * dy < limit) return true;
      }
      const s = spawned[c];
      if (s >= 0) {
        const dx = plants.x[s] - px;
        const dy = plants.y[s] - py;
        if (dx * dx + dy * dy < limit) return true;
      }
    }
  }
  return false;
}

/**
 * Appends a plant at (x, y) mm that starts with `energy`, growing the pool if it is full. Takes nothing from the
 * ground.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../engine/species.mjs').Species} species
 * @param {number} x mm
 * @param {number} y mm
 * @param {number} seed uint32
 * @param {number} energy E
 * @returns {number} the new plant's slot
 */
export function appendPlant(state, species, x, y, seed, energy) {
  const i = state.count;
  ensureCapacity(state, i + 1);
  const pool = state.plants;
  const plant = createPlant(species, seed, [energy]);
  pool.x[i] = x;
  pool.y[i] = y;
  pool.id[i] = state.nextId;
  pool.seed[i] = seed;
  const { rotation, sizeUnit } = plantPlacement(seed);
  pool.rotation[i] = rotation;
  pool.sizeUnit[i] = sizeUnit;
  pool.plant[i] = plant;
  pool.held[i] = 0;
  pool.owed[i] = 0;
  pool.size[i] = livingSize(plant);
  pool.reserve[i] = plant.reserve[0];
  state.nextId++;
  state.count = i + 1;
  return i;
}

/**
 * Spawning (BRIEF.md section 4, G17): cells in index order; a cell above water_spawn_min draws one float against
 * p = 1 - exp(-lambda * h² * dt), with lambda ramping linearly to lambda_max at water_cap. A hit draws a uniform
 * position in the cell, is rejected (no charge) within min_spacing_mm of another plant, and spawns only if its own
 * cell can pay grass.seed_energy, which the new plant starts with. New plants are appended with nextId. Writes
 * `state` and `scratch`.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../params.mjs').GladeParams} params
 * @param {import('../engine/species.mjs').Species} species
 * @param {PlantScratch} scratch
 * @returns {number} plants spawned
 */
export function spawn(state, params, species, scratch) {
  const { grid, rng } = state;
  const { nx, ny, h, x0, y0, density } = grid;
  const cells = nx * ny;
  if (scratch.nx !== nx || scratch.ny !== ny) {
    throw new Error(`spawn: scratch was built for a ${scratch.nx}x${scratch.ny} grid but the grid is ${nx}x${ny}; ` +
      'build it with createPlantScratch(state.grid, state.capacity) after a structural change');
  }

  const area = cellArea(grid);
  const { water_spawn_min: spawnMin, water_cap: cap, lambda_max: lambdaMax, dt, min_spacing_mm: spacing } = params;
  const seedEnergy = params.grass.seed_energy;
  const seedDensity = seedEnergy / area;
  let spawned = 0;
  // The bucket index is built when the first candidate reaches the spacing check, before any spawn this step,
  // so a step without candidates skips the O(n) rebuild.
  let bucketsBuilt = false;
  for (let c = 0; c < cells; c++) {
    const rho = density[c];
    if (!(rho > spawnMin)) continue;
    const lambda = lambdaMax * Math.min(1, (rho - spawnMin) / (cap - spawnMin));
    const p = 1 - Math.exp(-lambda * area * dt);
    if (nextFloat(rng, rng) >= p) continue;
    const ix = c % nx;
    const iy = (c - ix) / nx;
    const px = Math.fround(x0 + (ix + nextFloat(rng, rng)) * h);
    const py = Math.fround(y0 + (iy + nextFloat(rng, rng)) * h);
    // Float32 rounding can push a position onto the next cell's edge; the stored value must stay in this cell.
    if (cellOf(grid, px, py) !== c) continue;
    if (!bucketsBuilt) {
      buildBuckets(state, scratch);
      bucketsBuilt = true;
    }
    if (tooClose(state, scratch, ix, iy, px, py, spacing)) continue;
    if (density[c] < seedDensity) continue;
    density[c] -= seedDensity;
    scratch.spawned[c] = appendPlant(state, species, px, py, nextU32(rng, rng), seedEnergy);
    spawned++;
  }
  return spawned;
}
