// Glade plants: upkeep and growth feeding, decline, death, removal and spawning (BRIEF.md sections 3, 4).
// Operators mutate only the state they are handed, which the step has already filled with cloneInto (GL grill G11).
import { PLANT_MAX, V_DEAD } from '../params.mjs';
import { nextFloat, nextU32 } from './rng.mjs';
import { bilinear, cellOf, createBilinear, ensureCapacity } from './state.mjs';

/** Relative tolerance under which a bilinear draw counts as the full ask (weights sum to 1 only to rounding). */
const FULL_DEMAND_TOLERANCE = 1e-9;

/**
 * Per-module scratch (G13), not double-buffered. The bucket index lists the pool slots per cell (counting sort of
 * the stored Float32 positions); `spawned` holds the slot of the plant a cell spawned this step, or -1.
 * `missedUpkeep` carries each plant's unmet upkeep from feed's first pass to its second.
 * @typedef {object} PlantScratch
 * @property {number} nx grid shape the scratch was built for
 * @property {number} ny
 * @property {import('./state.mjs').Bilinear} bil
 * @property {Int32Array} cellStart bucket offsets into cellItems, length nx * ny + 1
 * @property {Int32Array} cellItems pool slots grouped by cell, length >= the pool capacity
 * @property {Int32Array} plantCell cell of each pool slot while building the index, same length as cellItems
 * @property {Int32Array} spawned per cell: the pool slot spawned there this step, or -1
 * @property {Float64Array} missedUpkeep per pool slot: E of upkeep the ground could not serve this step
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
    missedUpkeep: new Float64Array(capacity),
  };
}

/** @param {import('./state.mjs').Grid} grid @returns {number} cell area in m² */
const cellArea = (grid) => (grid.h * grid.h) / 1e6;

/**
 * Bilinear withdrawal (G12): cell i is asked for w_i * amount and gives min(ask, its energy); a short cell is not
 * made up by the others. Writes `grid.density`.
 * @param {import('./state.mjs').Grid} grid
 * @param {number} x mm
 * @param {number} y mm
 * @param {number} amount E requested
 * @param {import('./state.mjs').Bilinear} bil scratch from createBilinear()
 * @returns {number} E taken, at most `amount`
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
 * Feeding (G36 to G38, G43). Pass 1 serves every plant's upkeep `r_maintain * dt` oldest first (pool order), consumed;
 * pass 2 serves every plant's growth `min(r * dt, PLANT_MAX - energy)` oldest first, stored 1:1. Then each plant
 * declines by `decline_rate * dt` times its missed fraction: of upkeep and growth while young, of upkeep only once
 * mature (`peak >= PLANT_MAX`), so a mature plant short of growth holds. `peak` follows the highest stored energy. A
 * plant at `energy <= V_DEAD * peak` at the start of the step is dead: it skips both draws and loses
 * `decline_rate * dt`. Plants at energy 0 are removed by order-preserving compaction. Writes `state` (density, pool,
 * count) and `scratch.missedUpkeep`.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../params.mjs').GladeParams} params
 * @param {PlantScratch} scratch
 * @returns {number} E that left the system (upkeep plus decline), from the stored Float32 energies
 */
export function feed(state, params, scratch) {
  const { grid, plants } = state;
  const { x, y, energy, peak, id, seed } = plants;
  const count = state.count;
  if (scratch.missedUpkeep.length < state.capacity) scratch.missedUpkeep = new Float64Array(state.capacity);
  const { missedUpkeep, bil } = scratch;
  const upkeep = params.r_maintain * params.dt;
  const growthRate = params.r * params.dt;
  const declineStep = params.decline_rate * params.dt;
  let consumed = 0;

  for (let i = 0; i < count; i++) {
    if (energy[i] <= V_DEAD * peak[i]) continue;
    const taken = drawAt(grid, x[i], y[i], upkeep, bil);
    consumed += taken;
    const missed = upkeep - taken;
    missedUpkeep[i] = missed > upkeep * FULL_DEMAND_TOLERANCE ? missed : 0;
  }

  // Decline touches no ground, so applying it right after a plant's growth draw equals applying it after the pass.
  // Compaction only writes slots below i, so slot i is still this plant's when it is read.
  let write = 0;
  for (let i = 0; i < count; i++) {
    const before = energy[i];
    const high = peak[i];
    const dead = before <= V_DEAD * high;
    const growth = dead ? 0 : Math.min(growthRate, PLANT_MAX - before);
    let taken = 0;
    let missedGrowth = 0;
    if (growth > 0) {
      taken = drawAt(grid, x[i], y[i], growth, bil);
      if (growth - taken > growth * FULL_DEMAND_TOLERANCE) missedGrowth = growth - taken;
    }
    let missedFraction = 1;
    if (!dead) {
      missedFraction = high >= PLANT_MAX
        ? missedUpkeep[i] / upkeep
        : (missedUpkeep[i] + missedGrowth) / (upkeep + growth);
    }
    const stored = Math.fround(Math.min(PLANT_MAX, Math.max(0, before + taken - declineStep * missedFraction)));
    consumed += taken - (stored - before);
    if (stored <= 0) continue;
    if (write !== i) {
      x[write] = x[i];
      y[write] = y[i];
      id[write] = id[i];
      seed[write] = seed[i];
    }
    peak[write] = Math.max(high, stored);
    energy[write] = stored;
    write++;
  }
  state.count = write;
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
 * Spawning (BRIEF.md section 4, G17): cells in index order; a cell above E_spawn_min draws one float against
 * p = 1 - exp(-lambda * h² * dt), with lambda ramping linearly to lambda_max at E_cap. A hit draws a uniform position
 * in the cell, is rejected (no charge) within min_spacing_mm of another plant, and spawns only if its own
 * cell can pay seed_energy. New plants are appended with nextId. Writes `state` and `scratch`.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../params.mjs').GladeParams} params
 * @param {PlantScratch} scratch
 * @returns {number} plants spawned
 */
export function spawn(state, params, scratch) {
  const { grid, rng } = state;
  const { nx, ny, h, x0, y0, density } = grid;
  const cells = nx * ny;
  if (scratch.nx !== nx || scratch.ny !== ny) {
    throw new Error(`spawn: scratch was built for a ${scratch.nx}x${scratch.ny} grid but the grid is ${nx}x${ny}; ` +
      'build it with createPlantScratch(state.grid, state.capacity) after a structural change');
  }

  const area = cellArea(grid);
  const { E_spawn_min: eMin, E_cap: eCap, lambda_max: lambdaMax, dt, min_spacing_mm: spacing } = params;
  const seedEnergy = Math.fround(params.seed_energy);
  const seedDensity = seedEnergy / area;
  let spawned = 0;
  // The bucket index is built when the first candidate reaches the spacing check, before any spawn this step,
  // so a step without candidates skips the O(n) rebuild.
  let bucketsBuilt = false;
  for (let c = 0; c < cells; c++) {
    const rho = density[c];
    if (!(rho > eMin)) continue;
    const lambda = lambdaMax * Math.min(1, (rho - eMin) / (eCap - eMin));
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
    const i = state.count;
    ensureCapacity(state, i + 1, i);
    const plants = state.plants;
    plants.x[i] = px;
    plants.y[i] = py;
    plants.energy[i] = seedEnergy;
    plants.peak[i] = seedEnergy;
    plants.id[i] = state.nextId;
    plants.seed[i] = nextU32(rng, rng);
    state.nextId++;
    state.count = i + 1;
    scratch.spawned[c] = i;
    spawned++;
  }
  return spawned;
}
