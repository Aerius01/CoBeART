// Glade plants: feeding, engine steps and removal (BRIEF.md sections 3, 4). Operators change the state they are
// handed in place.
import { createOwnIndex } from '../engine/light.mjs';
import { demand } from '../engine/needs.mjs';
import { stepPlant } from '../engine/plant.mjs';
import { reachOf, uptakeOf } from '../engine/roots.mjs';
import { PLAIN_KEYS, TYPED_KEYS, bilinear, cellArea, cellOf, createBilinear } from './state.mjs';

/** Engine steps a plant takes per second, rounded to a whole number of simulation steps. */
export const PLANT_STEPS_PER_S = 6;

const MM_PER_M = 1000;

/**
 * Per-module scratch (G13).
 * @typedef {object} PlantScratch
 * @property {import('./state.mjs').Bilinear} bil
 * @property {import('../engine/light.mjs').OwnIndex} own serves every plant in turn
 */

/**
 * @param {import('./state.mjs').GladeState} state whose light map it is built for
 * @returns {PlantScratch}
 */
export function createPlantScratch({ light }) {
  return { bil: createBilinear(), own: createOwnIndex(light) };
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

/**
 * Which plants have their turn at a tick: those with `id % n` equal to this.
 * @param {number} tick may be negative
 * @param {number} n an engineInterval
 * @returns {number} in [0, n)
 */
export const dueGroup = (tick, n) => (n - (tick % n)) % n;

/** Whether the plant in slot `i` takes its engine step in this feed, or took it, for an engineInterval of `n`. */
export const isDue = ({ plants, tick }, i, n) => plants.id[i] % n === dueGroup(tick, n);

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
 * @param {readonly import('../engine/species.mjs').Species[]} speciesList indexed by the `kind` of a plant
 * @param {PlantScratch} scratch
 * @returns {PlantBooks}
 */
function stepDue(state, params, speciesList, { own, bil }) {
  const { light: map } = state;
  const { plant, kind, owed } = state.plants;
  const { dt } = params;
  const n = engineInterval(dt);
  const books = { waterUsed: 0, waterLost: 0, energyMade: 0, energyUsed: 0, energyLost: 0 };
  // One for all turns: the engine keeps neither.
  const place = { x: 0, y: 0, rotation: 0, mmPerModelMetre: 0 };
  const around = { map, own, place, water: 0, supply: 0, supplyOneMore: 0 };
  for (let i = 0; i < state.count; i++) {
    owed[i] += dt;
    if (!isDue(state, i, n)) continue;
    const species = speciesList[kind[i]];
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
 * @param {readonly import('../engine/species.mjs').Species[]} speciesList indexed by the `kind` of a plant
 * @param {PlantScratch} scratch
 * @returns {PlantBooks}
 */
export function feed(state, params, speciesList, scratch) {
  state.tick++;
  state.light.extinction = params.extinction;
  const books = stepDue(state, params, speciesList, scratch);
  removeGone(state);
  return books;
}
