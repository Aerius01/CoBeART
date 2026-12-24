// Glade plants: feeding, engine steps, removal and spawning (BRIEF.md sections 3, 4). Operators change the state they
// are handed in place.
import { createOwnIndex } from '../engine/light.mjs';
import { createPlant, stepPlant } from '../engine/plant.mjs';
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
const MM_PER_M = 1000;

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
 * Per-module scratch (G13). The bucket index lists the pool slots per cell (counting sort of the stored Float32
 * positions); `spawned` holds the slot of the plant a cell spawned this step, or -1.
 * @typedef {object} PlantScratch
 * @property {number} nx grid shape the scratch was built for
 * @property {number} ny
 * @property {import('./state.mjs').Bilinear} bil
 * @property {Int32Array} cellStart bucket offsets into cellItems, length nx * ny + 1
 * @property {Int32Array} cellItems pool slots grouped by cell, length >= the pool capacity
 * @property {Int32Array} plantCell cell of each pool slot while building the index, same length as cellItems
 * @property {Int32Array} spawned per cell: the pool slot spawned there this step, or -1
 * @property {import('../engine/light.mjs').OwnIndex} own serves every plant in turn
 */

/**
 * @param {import('./state.mjs').GladeState} state whose grid, light map and capacity it is built for; the bucket index
 *   grows later with the pool
 * @returns {PlantScratch}
 */
export function createPlantScratch({ grid, light, capacity }) {
  const cells = grid.nx * grid.ny;
  return {
    nx: grid.nx,
    ny: grid.ny,
    bil: createBilinear(),
    cellStart: new Int32Array(cells + 1),
    cellItems: new Int32Array(capacity),
    plantCell: new Int32Array(capacity),
    spawned: new Int32Array(cells),
    own: createOwnIndex(light),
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
 * The two draws of one simulation step (GE48), each oldest first: what every plant's leaves are expected to need, then
 * what fills its estimated reserve, together at most its uptake. A dead plant (no living leaf) draws nothing. What is
 * drawn is held for the plant.
 * @param {import('./state.mjs').GladeState} state
 * @param {number} dt s
 * @param {import('../engine/species.mjs').Species} species
 * @param {PlantScratch} scratch
 */
function draw(state, dt, species, { bil }) {
  const { grid, count } = state;
  const { x, y, held, owed, water, need, alive } = state.plants;
  const uptake = species.water.uptake * dt;
  const reserveMax = species.water.reserve_max;
  for (let i = 0; i < count; i++) {
    const ask = Math.min(need[i] * dt, uptake);
    if (alive[i] && ask > 0) held[i] += drawAt(grid, x[i], y[i], ask, bil);
  }
  for (let i = 0; i < count; i++) {
    if (!alive[i]) continue;
    // What is held still has to pay for the time since the last engine step.
    const room = reserveMax - water[i] - held[i] + need[i] * (owed[i] + dt);
    const ask = Math.min(uptake - Math.min(need[i] * dt, uptake), room);
    if (ask > 0) held[i] += drawAt(grid, x[i], y[i], ask, bil);
  }
}

/**
 * Water per s the ground can still give a plant: its uptake, or what lies in the cells it draws from, spread over the
 * horizon of its decisions (GM25).
 * @param {import('./state.mjs').Grid} grid
 * @param {number} x mm
 * @param {number} y mm
 * @param {import('../engine/species.mjs').Species} species
 * @param {import('./state.mjs').Bilinear} bil scratch from createBilinear()
 * @returns {number}
 */
export function supplyAt(grid, x, y, species, bil) {
  bilinear(grid, x, y, bil);
  let density = 0;
  for (let k = 0; k < 4; k++) if (bil.weight[k] > 0) density += grid.density[bil.index[k]];
  return Math.min(species.water.uptake, (density * cellArea(grid)) / species.decisions.horizon_s);
}

/**
 * Where and how large the renderer draws a plant.
 * @param {import('./state.mjs').PlantPool} plants
 * @param {number} i slot
 * @param {import('../params.mjs').GladeParams} params
 * @returns {import('../engine/light.mjs').PlantPlace}
 */
export const placeOf = ({ x, y, rotation, sizeUnit }, i, { plant_scale: plantScale, size_jitter: jitter }) => ({
  x: x[i], y: y[i], rotation: rotation[i], mmPerModelMetre: MM_PER_M * plantScale * (1 + jitter * sizeUnit[i]),
});

/**
 * What the plants of one step moved, summed over their StepResults.
 * @typedef {object} PlantBooks
 * @property {number} waterUsed
 * @property {number} waterLost
 * @property {number} energyMade
 * @property {number} energyUsed
 * @property {number} energyLost
 */

/**
 * Gives every plant whose turn it is its engine step, with the water held for it and the time it is owed.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../params.mjs').GladeParams} params
 * @param {import('../engine/species.mjs').Species} species
 * @param {PlantScratch} scratch
 * @returns {PlantBooks}
 */
function stepDue(state, params, species, { own, bil }) {
  const { grid, light: map } = state;
  const { x, y, id, plant, held, owed, water, need, alive } = state.plants;
  const { dt } = params;
  const n = engineInterval(dt);
  const books = { waterUsed: 0, waterLost: 0, energyMade: 0, energyUsed: 0, energyLost: 0 };
  for (let i = 0; i < state.count; i++) {
    owed[i] += dt;
    if ((id[i] + state.tick) % n !== 0) continue;
    const around = {
      map, own, place: placeOf(state.plants, i, params), water: held[i],
      supply: supplyAt(grid, x[i], y[i], species, bil),
    };
    const result = stepPlant(plant[i], species, around, owed[i]);
    books.waterUsed += result.waterUsed;
    books.waterLost += result.waterLost;
    books.energyMade += result.energyMade;
    books.energyUsed += result.energyUsed;
    books.energyLost += result.energyLost;
    held[i] = 0;
    owed[i] = 0;
    water[i] = plant[i].water;
    need[i] = plant[i].need;
    alive[i] = plant[i].dead ? 0 : 1;
  }
  return books;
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
 * @returns {PlantBooks}
 */
export function feed(state, params, species, scratch) {
  state.tick++;
  state.light.extinction = species.extinction;
  draw(state, params.dt, species, scratch);
  const books = stepDue(state, params, species, scratch);
  removeGone(state);
  return books;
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
 * Appends a seedling of the species at (x, y) mm, growing the pool if it is full. Takes nothing from the ground.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../engine/species.mjs').Species} species
 * @param {number} x mm
 * @param {number} y mm
 * @param {number} seed uint32
 * @returns {number} the new plant's slot
 */
export function appendPlant(state, species, x, y, seed) {
  const i = state.count;
  ensureCapacity(state, i + 1);
  const pool = state.plants;
  const plant = createPlant(species, seed);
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
  pool.water[i] = plant.water;
  pool.need[i] = plant.need;
  pool.alive[i] = 1;
  state.nextId++;
  state.count = i + 1;
  return i;
}

/**
 * Spawning (BRIEF.md section 4, G17): cells in index order; a cell above water_spawn_min draws one float against
 * p = 1 - exp(-lambda * h² * dt), with lambda ramping linearly to lambda_max at water_cap. A hit draws a uniform
 * position in the cell, is rejected (no charge) within min_spacing_mm of another plant, and spawns only if its own
 * cell can pay the water a seedling starts with. New plants are appended with nextId. Writes `state` and `scratch`.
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
      'build it with createPlantScratch(state) after a structural change');
  }

  const area = cellArea(grid);
  const { water_spawn_min: spawnMin, water_cap: cap, lambda_max: lambdaMax, dt, min_spacing_mm: spacing } = params;
  const seedDensity = species.seedling.water / area;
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
    scratch.spawned[c] = appendPlant(state, species, px, py, nextU32(rng, rng));
    spawned++;
  }
  return spawned;
}
