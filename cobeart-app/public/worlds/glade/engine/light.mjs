// The light map (GM7, GM8): projected leaf area per column and height layer. Light falls from straight above, and what
// reaches a point is exp(-extinction * leaf area above it / column area). Areas are whole units, so that removing a
// blade restores the map exactly, and adding or removing one touches only its own cells. Pure module.

import { BLADE_POINTS, REFERENCE_AREA_MM2, bladePoints } from './blade.mjs';

/** The side of a column, mm. */
export const COLUMN_MM = 25;
const LAYER_MM = 30;
const LAYERS = 24;
const COLUMN_AREA_MM2 = COLUMN_MM * COLUMN_MM;
const UNITS_PER_MM2 = 100;

/**
 * @typedef {object} LightMap
 * @property {number} nx columns along x
 * @property {number} ny columns along y
 * @property {number} x0 mm
 * @property {number} y0 mm
 * @property {number} extinction may be changed at any time
 * @property {Int32Array} area 0.01 mm² per cell, index column * 24 + layer, with column = iy * nx + ix
 * @property {Int32Array} total 0.01 mm² per column, the sum of its cells
 */

/**
 * @typedef {object} Blade where a blade's points lie in the map
 * @property {Int32Array} cells cell index per point
 * @property {Int32Array} areas 0.01 mm² per point
 */

/**
 * @typedef {object} PlantPlace
 * @property {number} x mm
 * @property {number} y mm
 * @property {number} rotation rad
 * @property {number} mmPerModelMetre
 */

/**
 * The points of one plant's blades, chained by column.
 * @typedef {object} OwnIndex
 * @property {Int32Array} head first point per column, -1 for none
 * @property {Int32Array} next following point in the same column, -1 for none
 * @property {Int32Array} cell
 * @property {Float64Array} lit light the point catches, in units of area
 * @property {Int32Array} owner index of the point's blade
 * @property {number} count points held
 */

const scratch = new Float64Array(4 * BLADE_POINTS);

/**
 * @param {{x: readonly number[], y: readonly number[]}} arena bounds in mm
 * @param {number} extinction
 * @returns {LightMap}
 */
export function createLightMap(arena, extinction) {
  const nx = Math.ceil((arena.x[1] - arena.x[0]) / COLUMN_MM);
  const ny = Math.ceil((arena.y[1] - arena.y[0]) / COLUMN_MM);
  if (!(nx > 0 && ny > 0 && Number.isFinite(nx * ny))) {
    throw new Error(`createLightMap: arena is x ${arena.x}, y ${arena.y}; give finite [min, max] bounds in mm`);
  }
  if (!(extinction >= 0 && Number.isFinite(extinction))) {
    throw new Error(`createLightMap: extinction is ${extinction}; give a finite number of at least 0`);
  }
  return {
    nx, ny, x0: arena.x[0], y0: arena.y[0], extinction,
    area: new Int32Array(nx * ny * LAYERS), total: new Int32Array(nx * ny),
  };
}

/** @returns {Blade} */
export function createBlade() {
  return { cells: new Int32Array(BLADE_POINTS), areas: new Int32Array(BLADE_POINTS) };
}

const clampIndex = (value, count) => Math.min(count - 1, Math.max(0, Math.floor(value)));

/**
 * Writes the cells and areas of a blade into `blade`; the map is not changed. Points outside the arena count in the
 * edge columns, points above the top layer in the top layer.
 * @param {LightMap} map
 * @param {PlantPlace} plant
 * @param {Parameters<typeof bladePoints>[0]} shoot
 * @param {Parameters<typeof bladePoints>[1]} leaf
 * @param {number} age phyllochrons
 * @param {number} enclosing_m
 * @param {Blade} blade
 */
export function placeBlade(map, plant, shoot, leaf, age, enclosing_m, blade) {
  bladePoints(shoot, leaf, age, enclosing_m, scratch);
  const mm = plant.mmPerModelMetre;
  const cos = Math.cos(plant.rotation) * mm;
  const sin = Math.sin(plant.rotation) * mm;
  const unitsPerM2 = mm * mm * UNITS_PER_MM2;
  for (let i = 0; i < BLADE_POINTS; i++) {
    const px = scratch[4 * i];
    const py = scratch[4 * i + 1];
    const x = plant.x + cos * px - sin * py;
    const y = plant.y + sin * px + cos * py;
    const z = scratch[4 * i + 2] * mm;
    const area = scratch[4 * i + 3] * unitsPerM2;
    if (!Number.isFinite(x + y + z + area)) {
      throw new Error(`placeBlade: point ${i} is at (${x}, ${y}, ${z}) with area ${area}; check the plant ` +
        `${JSON.stringify(plant)}, the leaf ${JSON.stringify(leaf)}, age ${age} and enclosing_m ${enclosing_m}`);
    }
    const column = clampIndex((y - map.y0) / COLUMN_MM, map.ny) * map.nx + clampIndex((x - map.x0) / COLUMN_MM, map.nx);
    blade.cells[i] = column * LAYERS + clampIndex(z / LAYER_MM, LAYERS);
    blade.areas[i] = Math.round(area);
  }
}

/**
 * @param {Blade} blade
 * @returns {number} its area in the map's unit, 0.01 mm²
 */
export function bladeArea({ areas }) {
  let area = 0;
  for (let i = 0; i < BLADE_POINTS; i++) area += areas[i];
  return area;
}

/**
 * @param {LightMap} map
 * @param {Blade} blade
 */
export function addBlade(map, blade) {
  for (let i = 0; i < BLADE_POINTS; i++) {
    map.area[blade.cells[i]] += blade.areas[i];
    map.total[(blade.cells[i] / LAYERS) | 0] += blade.areas[i];
  }
}

/**
 * @param {LightMap} map
 * @param {Blade} blade as it was added
 */
export function removeBlade(map, blade) {
  for (let i = 0; i < BLADE_POINTS; i++) {
    map.area[blade.cells[i]] -= blade.areas[i];
    map.total[(blade.cells[i] / LAYERS) | 0] -= blade.areas[i];
  }
}

/** The factor of an area in units in the exponent. */
const perUnit = (map) => map.extinction / (COLUMN_AREA_MM2 * UNITS_PER_MM2);

/** Light point `i` of a blade catches, in units of area. */
function litPoint(map, blade, i, inMap) {
  const { cells, areas } = blade;
  const cell = cells[i];
  const column = (cell / LAYERS) | 0;
  // Everything in higher layers and half of the own layer.
  let above = map.total[column];
  for (let c = column * LAYERS; c < cell; c++) above -= map.area[c];
  above -= map.area[cell] / 2;
  if (inMap) {
    for (let j = 0; j < BLADE_POINTS; j++) {
      if (((cells[j] / LAYERS) | 0) !== column) continue;
      if (cells[j] > cell) above -= areas[j];
      else if (cells[j] === cell) above -= areas[j] / 2;
    }
  }
  return areas[i] * Math.exp(-perUnit(map) * above);
}

/**
 * @param {LightMap} map
 * @param {Blade} blade
 * @param {boolean} inMap whether the blade has been added: its own points then do not shade it
 * @returns {number} mm² of fully lit leaf
 */
export function caughtArea(map, blade, inMap) {
  let caught = 0;
  for (let i = 0; i < BLADE_POINTS; i++) {
    if (blade.areas[i] > 0) caught += litPoint(map, blade, i, inMap);
  }
  return caught / UNITS_PER_MM2;
}

/**
 * @param {number} mmPerModelMetre
 * @returns {number} mm² a full-size mature upright leaf shows from above, unshaded
 */
export const fullLeafArea = (mmPerModelMetre) => REFERENCE_AREA_MM2 * (mmPerModelMetre / 1000) ** 2;

/**
 * @param {LightMap} map
 * @returns {OwnIndex} empty; one serves every plant in turn
 */
export function createOwnIndex(map) {
  const points = 64 * BLADE_POINTS;
  return {
    head: new Int32Array(map.nx * map.ny).fill(-1), next: new Int32Array(points), cell: new Int32Array(points),
    lit: new Float64Array(points), owner: new Int32Array(points), count: 0,
  };
}

function grow(own, needed) {
  for (const key of /** @type {const} */ (['next', 'cell', 'lit', 'owner'])) {
    const bigger = new (/** @type {Int32ArrayConstructor} */ (own[key].constructor))(2 * needed);
    bigger.set(own[key]);
    own[key] = bigger;
  }
}

/**
 * Empties `own` and takes in one plant's blades with the light each catches now.
 * @param {OwnIndex} own
 * @param {LightMap} map holding every one of `blades`
 * @param {readonly Blade[]} blades
 */
export function fillOwn(own, map, blades) {
  clearOwn(own);
  const needed = blades.length * BLADE_POINTS;
  if (needed > own.next.length) grow(own, needed);
  for (let b = 0; b < blades.length; b++) {
    const blade = blades[b];
    for (let i = 0; i < BLADE_POINTS; i++) {
      if (blade.areas[i] === 0) continue;
      const n = own.count++;
      const column = (blade.cells[i] / LAYERS) | 0;
      own.cell[n] = blade.cells[i];
      own.lit[n] = litPoint(map, blade, i, true);
      own.owner[n] = b;
      own.next[n] = own.head[column];
      own.head[column] = n;
    }
  }
}

/**
 * Writes into `out` what each of the blades given to fillOwn catches, in fully lit full-size leaves.
 * @param {OwnIndex} own
 * @param {number} count blades given to fillOwn
 * @param {number} mmPerModelMetre
 * @param {Float64Array} out at least `count` numbers, by blade index
 */
export function caughtByOwn(own, count, mmPerModelMetre, out) {
  // Summed in units and divided once, so that no rounding builds up per point.
  const full = fullLeafArea(mmPerModelMetre) * UNITS_PER_MM2;
  out.fill(0, 0, count);
  for (let n = 0; n < own.count; n++) out[own.owner[n]] += own.lit[n];
  for (let k = 0; k < count; k++) out[k] /= full;
}

/** @param {OwnIndex} own */
export function clearOwn(own) {
  for (let n = 0; n < own.count; n++) own.head[(own.cell[n] / LAYERS) | 0] = -1;
  own.count = 0;
}

/**
 * Light the plant's other leaves lose to a blade that is not in the map yet, or would regain without one that was in
 * it when `own` was filled.
 * @param {OwnIndex} own
 * @param {LightMap} map
 * @param {Blade} blade
 * @param {number} [index] of the blade among those given to fillOwn, -1 for one not in the map; its own points are
 *   left out
 * @returns {number} mm²
 */
export function takenFromOwn(own, map, blade, index = -1) {
  const { cells, areas } = blade;
  const scale = index >= 0 ? perUnit(map) : -perUnit(map);
  let taken = 0;
  for (let i = 0; i < BLADE_POINTS; i++) {
    const column = (cells[i] / LAYERS) | 0;
    // Points of the blade that share a column shade together, so each column is visited once.
    let seen = false;
    for (let j = 0; j < i; j++) seen ||= ((cells[j] / LAYERS) | 0) === column;
    if (seen) continue;
    for (let n = own.head[column]; n >= 0; n = own.next[n]) {
      if (own.owner[n] === index) continue;
      const cell = own.cell[n];
      let depth = 0;
      for (let j = i; j < BLADE_POINTS; j++) {
        if (((cells[j] / LAYERS) | 0) !== column) continue;
        if (cells[j] > cell) depth += areas[j];
        else if (cells[j] === cell) depth += areas[j] / 2;
      }
      if (depth > 0) taken += own.lit[n] * Math.abs(Math.expm1(scale * depth));
    }
  }
  return taken / UNITS_PER_MM2;
}

/**
 * Adds a uniform leaf area to the top layer of every column: shade from above on everything below it. A negative index
 * takes the same whole units away again, so that adding and removing one index leaves the map as it was.
 * @param {LightMap} map changed in place
 * @param {number} index leaf area over the ground (leaf area index)
 */
export function addCanopy(map, index) {
  if (!Number.isFinite(index)) throw new Error(`addCanopy: index is ${index}; give a finite leaf area index`);
  // Rounded by size alone: rounding a negative half would not mirror the positive one.
  const units = Math.sign(index) * Math.round(Math.abs(index) * COLUMN_AREA_MM2 * UNITS_PER_MM2);
  for (let column = 0; column < map.total.length; column++) {
    map.area[column * LAYERS + LAYERS - 1] += units;
    map.total[column] += units;
  }
}

/**
 * Writes into `out` the share of light that reaches the floor, per column (index iy * nx + ix).
 * @param {LightMap} map
 * @param {Float32Array} out nx * ny numbers
 */
export function groundLight(map, out) {
  if (out.length !== map.total.length) {
    throw new Error(`groundLight: out has ${out.length} entries; give nx * ny = ${map.total.length}`);
  }
  const k = perUnit(map);
  for (let column = 0; column < out.length; column++) out[column] = Math.exp(-k * map.total[column]);
}
