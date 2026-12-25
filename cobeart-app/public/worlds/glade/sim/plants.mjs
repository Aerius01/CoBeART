// Glade plants: feeding, engine steps, removal, sowing and spawning (BRIEF.md sections 3, 4). Operators change the
// state they are handed in place.
import { createOwnIndex } from '../engine/light.mjs';
import { createPlant, demand, stepPlant } from '../engine/plant.mjs';
import { reachOf, uptakeOf } from '../engine/roots.mjs';
import { hasRipeSeed, releaseSeed } from '../engine/seeds.mjs';
import { nextFloat, nextU32, seedRng } from './rng.mjs';
import { PLAIN_KEYS, TYPED_KEYS, bilinear, cellOf, createBilinear, ensureCapacity } from './state.mjs';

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
 * Per-module scratch (G13). The index chains the pool slots of each cell, by their stored Float32 positions. It holds
 * only within one call of sow or spawn, which build it at their first seed that needs it and extend it with every
 * plant they add.
 * @typedef {object} PlantScratch
 * @property {number} nx grid shape the scratch was built for
 * @property {number} ny
 * @property {import('./state.mjs').Bilinear} bil
 * @property {boolean} indexed whether the index is built
 * @property {Int32Array} first per cell: a pool slot in it, or -1
 * @property {Int32Array} next per pool slot: another slot in its cell, or -1; at least as long as the pool holds plants
 * @property {import('../engine/light.mjs').OwnIndex} own serves every plant in turn
 */

/**
 * @param {import('./state.mjs').GladeState} state whose grid, light map and capacity it is built for; the index
 *   grows later with the pool
 * @returns {PlantScratch}
 */
export function createPlantScratch({ grid, light, capacity }) {
  return {
    nx: grid.nx,
    ny: grid.ny,
    bil: createBilinear(),
    indexed: false,
    first: new Int32Array(grid.nx * grid.ny),
    next: new Int32Array(capacity),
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
 * The ground a plant's roots reach: the cells whose centre lies within the reach of its units, at least its own, and
 * after them the further ones that one unit more would add.
 * @param {import('./state.mjs').Grid} grid
 * @param {number} x mm
 * @param {number} y mm
 * @param {number} reachMm of the first unit
 * @param {number} units at least 1
 * @returns {{ cells: Int32Array, near: number }} the first `near` cells are those the units reach
 */
export function findReach(grid, x, y, reachMm, units) {
  const { nx, ny, h, x0, y0 } = grid;
  const radius = reachOf(reachMm, units);
  const wider = reachOf(reachMm, units + 1);
  const near = [];
  const ring = [];
  const lastX = Math.min(nx - 1, Math.floor((x + wider - x0) / h));
  const lastY = Math.min(ny - 1, Math.floor((y + wider - y0) / h));
  for (let iy = Math.max(0, Math.floor((y - wider - y0) / h)); iy <= lastY; iy++) {
    for (let ix = Math.max(0, Math.floor((x - wider - x0) / h)); ix <= lastX; ix++) {
      const dx = x0 + (ix + 0.5) * h - x;
      const dy = y0 + (iy + 0.5) * h - y;
      const square = dx * dx + dy * dy;
      if (square <= radius * radius) near.push(iy * nx + ix);
      else if (square <= wider * wider) ring.push(iy * nx + ix);
    }
  }
  if (near.length === 0) {
    // The plant's own centre is the nearest, so the ring holds it if it holds anything.
    const own = cellOf(grid, x, y);
    const at = ring.indexOf(own);
    if (at >= 0) ring.splice(at, 1);
    near.push(own);
  }
  return { cells: Int32Array.from([...near, ...ring]), near: near.length };
}

/**
 * The cells of plant `i`, found anew if its units or `reachMm` changed since they were; `pool.near[i]` goes with them.
 * @param {import('./state.mjs').GladeState} state whose pool keeps them
 * @param {number} i slot of a living plant
 * @param {number} reachMm of the first unit
 * @returns {Int32Array}
 */
export function reachCells({ grid, plants: pool }, i, reachMm) {
  const { units } = pool.plant[i];
  if (pool.foundUnits[i] !== units || pool.foundReach[i] !== reachMm) {
    const { cells, near } = findReach(grid, pool.x[i], pool.y[i], reachMm, units);
    pool.cells[i] = cells;
    pool.near[i] = near;
    pool.foundUnits[i] = units;
    pool.foundReach[i] = reachMm;
  }
  return pool.cells[i];
}

/**
 * One plant's withdrawal (GM14): the first unit's share bilinearly from the four cells around it, the others' evenly
 * from the first `near` of `cells`. A short cell is not made up by the others. Writes `grid.density`.
 * @param {import('./state.mjs').Grid} grid
 * @param {number} x mm
 * @param {number} y mm
 * @param {number} units at least 1
 * @param {Int32Array} cells
 * @param {number} near
 * @param {number} amount water requested
 * @param {import('./state.mjs').Bilinear} bil scratch from createBilinear()
 * @returns {number} water taken, at most `amount` but for rounding
 */
export function drawRoots(grid, x, y, units, cells, near, amount, bil) {
  let taken = drawAt(grid, x, y, amount / units, bil);
  if (units === 1) return taken;
  const area = cellArea(grid);
  const density = grid.density;
  const ask = (amount * (units - 1)) / units / near;
  const thinner = ask / area;
  for (let k = 0; k < near; k++) {
    const c = cells[k];
    const available = density[c] * area;
    if (ask >= available) {
      taken += available;
      density[c] = 0;
    } else {
      taken += ask;
      density[c] -= thinner;
    }
  }
  return taken;
}

/**
 * Water per s the ground can still give plant `i`, with its present root units and with one more: what they take up, or
 * what lies in the cells they reach, spread over the horizon of its decisions (GM33). Nothing for a dead plant.
 * @param {import('./state.mjs').GladeState} state
 * @param {number} i slot
 * @param {import('../engine/species.mjs').Species} species
 * @param {{ supply: number, supplyOneMore: number }} [into] written and returned
 * @returns {{ supply: number, supplyOneMore: number }} `into`
 */
export function supplyOf(state, i, species, into = { supply: 0, supplyOneMore: 0 }) {
  const { grid, plants: { plant, near } } = state;
  const { dead, units } = plant[i];
  if (dead) {
    into.supply = 0;
    into.supplyOneMore = 0;
    return into;
  }
  const cells = reachCells(state, i, species.roots.reach_mm);
  const perDensity = cellArea(grid) / species.decisions.horizon_s;
  let density = 0;
  for (let k = 0; k < near[i]; k++) density += grid.density[cells[k]];
  into.supply = Math.min(uptakeOf(species, units), density * perDensity);
  for (let k = near[i]; k < cells.length; k++) density += grid.density[cells[k]];
  into.supplyOneMore = Math.min(uptakeOf(species, units + 1), density * perDensity);
  return into;
}

/**
 * Where and how large the renderer draws a plant.
 * @param {import('./state.mjs').PlantPool} plants
 * @param {number} i slot
 * @param {import('../params.mjs').GladeParams} params
 * @param {import('../engine/light.mjs').PlantPlace} [into] written and returned
 * @returns {import('../engine/light.mjs').PlantPlace} `into`
 */
export function placeOf({ x, y, rotation, sizeUnit }, i, { plant_scale: plantScale, size_jitter: jitter },
  into = { x: 0, y: 0, rotation: 0, mmPerModelMetre: 0 }) {
  into.x = x[i];
  into.y = y[i];
  into.rotation = rotation[i];
  into.mmPerModelMetre = MM_PER_M * plantScale * (1 + jitter * sizeUnit[i]);
  return into;
}

/**
 * What the plants of one step moved, summed over their StepResults.
 * @typedef {object} PlantBooks
 * @property {number} waterUsed
 * @property {number} waterLost
 * @property {number} energyMade
 * @property {number} energyUsed
 * @property {number} energyLost
 */

/** Whether the plant in slot `i` takes its engine step in this feed, or took it, for an engineInterval of `n`. */
export const isDue = ({ plants, tick }, i, n) => (plants.id[i] + tick) % n === 0;

/**
 * One plant's drink on its turn: what it wants for `dt`, taken from the ground its present roots reach. A dead plant
 * wants nothing. Writes `state.grid.density` and the plant's cells.
 * @param {import('./state.mjs').GladeState} state
 * @param {number} i slot
 * @param {import('../engine/species.mjs').Species} species
 * @param {number} dt s the plant is owed
 * @param {import('./state.mjs').Bilinear} bil scratch from createBilinear()
 * @returns {number} water taken
 */
function drink(state, i, species, dt, bil) {
  const { grid, plants: { x, y, plant, near } } = state;
  const ask = demand(plant[i], species, dt);
  if (ask === 0) return 0;
  const cells = reachCells(state, i, species.roots.reach_mm);
  return drawRoots(grid, x[i], y[i], plant[i].units, cells, near[i], ask, bil);
}

/**
 * Gives every plant whose turn it is its drink and its engine step, both for the time it is owed. Turns go in slot
 * order, so on scarce ground the earlier turn gets the water.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../params.mjs').GladeParams} params
 * @param {import('../engine/species.mjs').Species} species
 * @param {PlantScratch} scratch
 * @returns {PlantBooks}
 */
function stepDue(state, params, species, { own, bil }) {
  const { light: map } = state;
  const { plant, owed } = state.plants;
  const { dt } = params;
  const n = engineInterval(dt);
  const books = { waterUsed: 0, waterLost: 0, energyMade: 0, energyUsed: 0, energyLost: 0 };
  // One for all turns: the engine keeps neither.
  const place = { x: 0, y: 0, rotation: 0, mmPerModelMetre: 0 };
  const around = { map, own, place, water: 0, supply: 0, supplyOneMore: 0 };
  for (let i = 0; i < state.count; i++) {
    owed[i] += dt;
    if (!isDue(state, i, n)) continue;
    // The supply is read before the drink, because what is left right after a whole interval's drink understates the
    // ground.
    supplyOf(state, i, species, around);
    around.water = drink(state, i, species, owed[i], bil);
    placeOf(state.plants, i, params, place);
    const result = stepPlant(plant[i], species, around, owed[i]);
    books.waterUsed += result.waterUsed;
    books.waterLost += result.waterLost;
    books.energyMade += result.energyMade;
    books.energyUsed += result.energyUsed;
    books.energyLost += result.energyLost;
    owed[i] = 0;
  }
  return books;
}

/** Moves the entries [from, end) of a plain array down to `to`. */
function moveDown(array, to, from, end) {
  for (let i = from; i < end; i++) array[to + i - from] = array[i];
}

/** Drops the plants that are gone, keeping the order of the others: what follows the first of them moves, in runs. */
function removeGone(state) {
  const { plants: pool, count } = state;
  const { plant } = pool;
  let write = 0;
  while (write < count && !plant[write].gone) write++;
  if (write === count) return;
  for (let from = write + 1; from < count; from++) {
    if (plant[from].gone) continue;
    let end = from + 1;
    while (end < count && !plant[end].gone) end++;
    for (const key of TYPED_KEYS) pool[key].copyWithin(write, from, end);
    for (const key of PLAIN_KEYS) moveDown(pool[key], write, from, end);
    write += end - from;
    from = end;
  }
  // The dropped plants must not stay referenced.
  for (const key of PLAIN_KEYS) pool[key].length = write;
  state.count = write;
}

/**
 * One step of feeding: the drinks and engine steps that are due (every plant takes one of each every
 * `engineInterval(dt)` steps, staggered by `id`), then the removal of gone plants. Advances `state.tick`.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../params.mjs').GladeParams} params
 * @param {import('../engine/species.mjs').Species} species
 * @param {PlantScratch} scratch
 * @returns {PlantBooks}
 */
export function feed(state, params, species, scratch) {
  state.tick++;
  state.light.extinction = species.extinction;
  const books = stepDue(state, params, species, scratch);
  removeGone(state);
  return books;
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

/** Leaves the index to be built by the first seed that needs it. Throws if the scratch is for another grid. */
function forgetIndex({ grid: { nx, ny } }, scratch) {
  if (scratch.nx !== nx || scratch.ny !== ny) {
    throw new Error(`the plant scratch was built for a ${scratch.nx}x${scratch.ny} grid but the grid is ${nx}x${ny}; ` +
      'build it with createPlantScratch(state) after a structural change');
  }
  scratch.indexed = false;
}

/**
 * True when a plant at (px, py) mm in cell `cell` is closer than `spacing` to any plant of the pool. Searches
 * `max(1, ceil(spacing / h))` cells each way, which covers every closer position.
 * @param {import('./state.mjs').GladeState} state
 * @param {PlantScratch} scratch
 * @param {number} cell
 * @param {number} px
 * @param {number} py
 * @param {number} spacing mm
 * @returns {boolean}
 */
function tooClose(state, scratch, cell, px, py, spacing) {
  if (!scratch.indexed) {
    scratch.first.fill(-1);
    for (let i = 0; i < state.count; i++) enterIndex(state, scratch, i);
    scratch.indexed = true;
  }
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
 * Appends a seedling of the species at (x, y) mm, growing the pool if it is full, which replaces the pool's arrays.
 * Takes nothing from the ground.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../engine/species.mjs').Species} species
 * @param {number} x mm
 * @param {number} y mm
 * @param {number} seed uint32
 * @param {number | null} [paid] energy its parent paid for it, as for createPlant
 * @returns {number} the new plant's slot
 */
export function appendPlant(state, species, x, y, seed, paid = null) {
  const i = state.count;
  ensureCapacity(state, i + 1);
  const pool = state.plants;
  const plant = createPlant(species, seed, paid);
  pool.x[i] = x;
  pool.y[i] = y;
  pool.id[i] = state.nextId;
  pool.seed[i] = seed;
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
function takeRoot(state, species, scratch, cell, px, py, paid) {
  state.grid.density[cell] -= species.seedling.water / cellArea(state.grid);
  enterIndex(state, scratch, appendPlant(state, species, px, py, nextU32(state.rng, state.rng), paid));
}

/**
 * The plants' own seeds (GM15, GM33): each plant that took its engine step in this simulation step and holds a ripe
 * seed tries one place, uniform over the disc of `seeds.range_mm` around it, in slot order. The two draws of a try come
 * from the state's stream. A seed that lands in the arena and finds room leaves its parent, whose payment the seedling
 * holds in full (GM32); any other try costs nothing and the seed stays. Follows `feed`. Writes `state` and `scratch`.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../params.mjs').GladeParams} params
 * @param {import('../engine/species.mjs').Species} species
 * @param {PlantScratch} scratch
 * @returns {number} plants sown
 */
export function sow(state, params, species, scratch) {
  forgetIndex(state, scratch);
  if (species.seeds.worth === 0) return 0;
  const { grid, rng } = state;
  const { nx, ny, h, x0, y0 } = grid;
  const n = engineInterval(params.dt);
  const parents = state.count;
  for (let i = 0; i < parents; i++) {
    if (!isDue(state, i, n)) continue;
    const parent = state.plants.plant[i];
    if (!hasRipeSeed(parent)) continue;
    // The root makes the places uniform over the area.
    const distance = species.seeds.range_mm * Math.sqrt(nextFloat(rng, rng));
    const angle = 2 * Math.PI * nextFloat(rng, rng);
    const px = Math.fround(state.plants.x[i] + distance * Math.cos(angle));
    const py = Math.fround(state.plants.y[i] + distance * Math.sin(angle));
    // cellOf would move a seed from outside into an edge cell.
    if (px < x0 || py < y0 || px >= x0 + nx * h || py >= y0 + ny * h) continue;
    const cell = cellOf(grid, px, py);
    if (hasRoom(state, params, species, scratch, cell, px, py)) {
      takeRoot(state, species, scratch, cell, px, py, releaseSeed(parent));
    }
  }
  return state.count - parents;
}

/**
 * Automatic seeds (BRIEF.md section 4, G17), which have no parent: cells in index order; a cell above water_spawn_min
 * draws one float against p = 1 - exp(-lambda * h² * dt), with lambda ramping linearly to lambda_max at water_cap. A
 * hit draws a uniform position in the cell and takes root if there is room. Writes `state` and `scratch`.
 * @param {import('./state.mjs').GladeState} state
 * @param {import('../params.mjs').GladeParams} params
 * @param {import('../engine/species.mjs').Species} species
 * @param {PlantScratch} scratch
 * @returns {number} plants spawned
 */
export function spawn(state, params, species, scratch) {
  forgetIndex(state, scratch);
  const { grid, rng } = state;
  const { nx, ny, h, x0, y0, density } = grid;
  const cells = nx * ny;
  const area = cellArea(grid);
  const { water_spawn_min: spawnMin, water_cap: cap, lambda_max: lambdaMax, dt } = params;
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
    if (hasRoom(state, params, species, scratch, c, px, py)) takeRoot(state, species, scratch, c, px, py, null);
  }
  return state.count - before;
}
