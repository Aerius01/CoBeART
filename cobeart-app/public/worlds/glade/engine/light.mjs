// The light map (GM7, GM8): projected area of leaves and flowers per column and height layer. Light falls from
// straight above, and what reaches a point is exp(-extinction * leaf area above it / column area). Areas are whole
// units, so that removing a blade restores the map exactly, and adding or removing one touches only its own columns.
// Pure module.

import { BLADE_POINTS, REFERENCE_AREA_MM2, bladePoints, flowerPoints } from './blade.mjs';

/** The side of a column, mm. */
export const COLUMN_MM = 25;
/** Columns along the side of a tile, the squares over which the map notes its changes. */
const TILE_COLUMNS = 8;
const LAYER_MM = 30;
const LAYERS = 24;
/** Levels of a column: the floor, then the layers from the lowest up. */
const LEVELS = LAYERS + 1;
const COLUMN_AREA_MM2 = COLUMN_MM * COLUMN_MM;
const UNITS_PER_MM2 = 100;
/** A leaf area index of 1 in the unit of `map.shade`, which counts half area units. */
export const SHADE_PER_LAI = COLUMN_AREA_MM2 * UNITS_PER_MM2 * 2;

/**
 * @typedef {object} LightMap
 * @property {number} nx columns along x
 * @property {number} ny columns along y
 * @property {number} x0 mm
 * @property {number} y0 mm
 * @property {number} extinction may be changed at any time
 * @property {Int32Array} shade leaf area above the middle of each cell, that of all higher layers and half of its own,
 *   in 0.005 mm² (half an area unit, so that the half stays whole). Index column * 25 + level, with column =
 *   iy * nx + ix; level 0 is the floor, level n the nth layer from below. Light is read about ten times as often as
 *   blades change, so the map holds these sums and not the area per cell. Only enterBlade and addCanopy write it, as
 *   they note the change.
 * @property {number} changes how often `shade` has changed
 * @property {number} tilesX tiles along x
 * @property {Float64Array} changedAt per tile (index ty * tilesX + tx) the number of its last change, 0 for none
 */

/**
 * A rectangle of tiles, its ends included.
 * @typedef {object} TileBox
 * @property {number} x0
 * @property {number} x1 below x0 if the box is empty
 * @property {number} y0
 * @property {number} y1
 */

/**
 * Where the points of blades lie in the map. A blade is BLADE_STRIDE integers from its start index `at` on: the index
 * in `shade` of each point's cell, then the area of each point in 0.01 mm².
 * @typedef {Int32Array} Blades
 */

/** Integers per blade. */
export const BLADE_STRIDE = 2 * BLADE_POINTS;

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
  const tilesX = Math.ceil(nx / TILE_COLUMNS);
  return {
    nx, ny, x0: arena.x[0], y0: arena.y[0], extinction,
    shade: new Int32Array(nx * ny * LEVELS),
    changes: 0, tilesX, changedAt: new Float64Array(tilesX * Math.ceil(ny / TILE_COLUMNS)),
  };
}

const clampIndex = (value, count) => Math.min(count - 1, Math.max(0, Math.floor(value)));

/** Writes the cells and areas of the points in `scratch`, those of `organ` at `age`, into `blades` for `caller`. */
function writePoints(caller, map, plant, organ, age, blades, at) {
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
      throw new Error(`${caller}: point ${i} is at (${x}, ${y}, ${z}) with area ${area}; check the plant ` +
        `${JSON.stringify(plant)}, the organ ${JSON.stringify(organ)}, where it stands and its age ${age}`);
    }
    const column = clampIndex((y - map.y0) / COLUMN_MM, map.ny) * map.nx + clampIndex((x - map.x0) / COLUMN_MM, map.nx);
    blades[at + i] = column * LEVELS + 1 + clampIndex(z / LAYER_MM, LAYERS);
    blades[at + BLADE_POINTS + i] = Math.round(area);
  }
}

/**
 * Writes the cells and areas of a blade into `blades`; the map is not changed. Points outside the arena count in the
 * edge columns, points above the top layer in the top layer.
 * @param {LightMap} map
 * @param {PlantPlace} plant
 * @param {Parameters<typeof bladePoints>[0]} shoot
 * @param {Parameters<typeof bladePoints>[1]} leaf
 * @param {number} age phyllochrons
 * @param {number} enclosing_m
 * @param {number} areaFactor as for bladePoints
 * @param {Blades} blades
 * @param {number} at
 */
export function placeBlade(map, plant, shoot, leaf, age, enclosing_m, areaFactor, blades, at) {
  bladePoints(shoot, leaf, age, enclosing_m, areaFactor, scratch);
  writePoints('placeBlade', map, plant, leaf, age, blades, at);
}

/**
 * The same for a flower.
 * @param {LightMap} map
 * @param {PlantPlace} plant
 * @param {Pick<import('./stems.mjs').Stand, 'base'>} stand
 * @param {Parameters<typeof flowerPoints>[1]} flower
 * @param {Parameters<typeof flowerPoints>[2]} organ
 * @param {number} age phyllochrons
 * @param {Blades} blades
 * @param {number} at
 */
export function placeFlower(map, plant, { base }, flower, organ, age, blades, at) {
  flowerPoints(base, flower, organ, age, scratch);
  writePoints('placeFlower', map, plant, flower, age, blades, at);
}

/**
 * @param {Blades} blades
 * @param {number} at
 * @returns {number} its area in the map's unit, 0.01 mm²
 */
export function bladeArea(blades, at) {
  let area = 0;
  for (let i = at + BLADE_POINTS; i < at + BLADE_STRIDE; i++) area += blades[i];
  return area;
}

/**
 * @param {LightMap} map
 * @param {Blades} blades
 * @param {readonly number[]} slots blade k starts at slots[k] * BLADE_STRIDE
 * @returns {number} the summed shade above every point of those blades, in the unit of `map.shade`
 */
export function shadeSum({ shade }, blades, slots) {
  let sum = 0;
  for (let k = 0; k < slots.length; k++) {
    const at = slots[k] * BLADE_STRIDE;
    for (let i = at; i < at + BLADE_POINTS; i++) sum += shade[blades[i]];
  }
  return sum;
}

/** The tile that column `i` of a row, or row `i` of the map, lies in along its axis. */
const tileOf = (i) => (i / TILE_COLUMNS) | 0;

/**
 * Makes `box` the smallest one that holds every point of the blades in those slots.
 * @param {LightMap} map
 * @param {Blades} blades
 * @param {readonly (readonly number[])[]} slotLists
 * @param {TileBox} box changed in place
 */
export function boundTiles({ nx }, blades, slotLists, box) {
  box.x0 = box.y0 = Infinity;
  box.x1 = box.y1 = -1;
  for (const slots of slotLists) {
    for (const slot of slots) {
      for (let i = slot * BLADE_STRIDE; i < slot * BLADE_STRIDE + BLADE_POINTS; i++) {
        const column = (blades[i] / LEVELS) | 0;
        const x = tileOf(column % nx);
        const y = tileOf((column / nx) | 0);
        box.x0 = Math.min(box.x0, x);
        box.x1 = Math.max(box.x1, x);
        box.y0 = Math.min(box.y0, y);
        box.y1 = Math.max(box.y1, y);
      }
    }
  }
}

/**
 * @param {LightMap} map
 * @param {TileBox} box
 * @param {number} since a former `map.changes`
 * @returns {boolean} whether the shade in the box may have changed after that; false only if it did not
 */
export function changedSince({ tilesX, changedAt }, { x0, x1, y0, y1 }, since) {
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) if (changedAt[y * tilesX + x] > since) return true;
  }
  return false;
}

/**
 * @param {LightMap} map
 * @param {Blades} blades
 * @param {number} at
 * @param {1 | -1} sign 1 adds the blade, -1 takes it out again, unchanged since it was added
 */
export function enterBlade(map, blades, at, sign) {
  const { shade, nx, tilesX, changedAt } = map;
  map.changes++;
  for (let i = at; i < at + BLADE_POINTS; i++) {
    const cell = blades[i];
    const units = sign * blades[i + BLADE_POINTS];
    for (let below = cell - (cell % LEVELS); below < cell; below++) shade[below] += 2 * units;
    shade[cell] += units;
    const column = (cell / LEVELS) | 0;
    changedAt[tileOf((column / nx) | 0) * tilesX + tileOf(column % nx)] = map.changes;
  }
}

/** The factor of an area in units in the exponent. */
const perUnit = (map) => map.extinction / (COLUMN_AREA_MM2 * UNITS_PER_MM2);

// Math.exp would take over half of the time spent on light. Shade is a whole number, so its exponential is the product
// of two table entries, one for the high bits and one for the low ones. The tables hold one extinction at a time and
// end at a leaf area index of 8.4, which grass seldom reaches.
const TABLE_BITS = 10;
const TABLE_SIZE = 1 << TABLE_BITS;
const lowBits = new Float64Array(TABLE_SIZE);
const highBits = new Float64Array(TABLE_SIZE);
let tableExtinction = NaN;

/**
 * @param {LightMap} map
 * @param {number} shade a whole number, in the unit of `map.shade`
 * @returns {number} the share of light left under it
 */
function transmitted(map, shade) {
  if (map.extinction !== tableExtinction) {
    tableExtinction = map.extinction;
    const perShade = perUnit(map) / 2;
    for (let i = 0; i < TABLE_SIZE; i++) {
      lowBits[i] = Math.exp(-perShade * i);
      highBits[i] = Math.exp(-perShade * i * TABLE_SIZE);
    }
  }
  const high = shade >> TABLE_BITS;
  return high < TABLE_SIZE ? highBits[high] * lowBits[shade & (TABLE_SIZE - 1)] : Math.exp((-perUnit(map) / 2) * shade);
}

/** Light point `i` of a blade catches, in units of area. */
function litPoint(map, blades, at, i, inMap) {
  const cell = blades[at + i];
  let shade = map.shade[cell];
  if (inMap) {
    const column = (cell / LEVELS) | 0;
    for (let j = at; j < at + BLADE_POINTS; j++) {
      const other = blades[j];
      if (((other / LEVELS) | 0) !== column) continue;
      if (other > cell) shade -= 2 * blades[j + BLADE_POINTS];
      else if (other === cell) shade -= blades[j + BLADE_POINTS];
    }
  }
  return blades[at + BLADE_POINTS + i] * transmitted(map, shade);
}

/**
 * @param {LightMap} map
 * @param {Blades} blades
 * @param {number} at
 * @param {boolean} inMap whether the blade has been added: its own points then do not shade it
 * @returns {number} mm² of fully lit leaf
 */
export function caughtArea(map, blades, at, inMap) {
  let caught = 0;
  for (let i = 0; i < BLADE_POINTS; i++) {
    if (blades[at + BLADE_POINTS + i] > 0) caught += litPoint(map, blades, at, i, inMap);
  }
  return caught / UNITS_PER_MM2;
}

/**
 * @param {LightMap} map
 * @param {Blades} blades
 * @param {number} at
 * @param {boolean} inMap as for caughtArea
 * @returns {number} the share of the blade that is lit, from 0 to 1; 1 for one too small to have an area
 */
export function litShare(map, blades, at, inMap) {
  const area = bladeArea(blades, at);
  return area === 0 ? 1 : (caughtArea(map, blades, at, inMap) * UNITS_PER_MM2) / area;
}

/**
 * @param {number} mmPerModelMetre
 * @param {number} areaFactor `area_factor` of the species' leaves, by which bladePoints widens them too, so that light
 *   stays a share of what a full-size leaf of the species can catch
 * @returns {number} mm² a full-size mature upright leaf shows from above, unshaded
 */
export const fullLeafArea = (mmPerModelMetre, areaFactor) =>
  REFERENCE_AREA_MM2 * (mmPerModelMetre / 1000) ** 2 * areaFactor;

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
 * @param {Blades} blades
 * @param {readonly number[]} slots of the plant's blades: blade k starts at slots[k] * BLADE_STRIDE
 */
export function fillOwn(own, map, blades, slots) {
  clearOwn(own);
  const needed = slots.length * BLADE_POINTS;
  if (needed > own.next.length) grow(own, needed);
  const { head, next, cell, lit, owner } = own;
  let n = 0;
  for (let k = 0; k < slots.length; k++) {
    const at = slots[k] * BLADE_STRIDE;
    for (let i = 0; i < BLADE_POINTS; i++) {
      if (blades[at + BLADE_POINTS + i] === 0) continue;
      const column = (blades[at + i] / LEVELS) | 0;
      cell[n] = blades[at + i];
      lit[n] = litPoint(map, blades, at, i, true);
      owner[n] = k;
      next[n] = head[column];
      head[column] = n;
      n++;
    }
  }
  own.count = n;
}

/**
 * Writes into `out` what each of the blades given to fillOwn catches, in fully lit full-size leaves.
 * @param {OwnIndex} own
 * @param {number} count blades given to fillOwn
 * @param {number} fullArea fullLeafArea of the plant, mm²
 * @param {Float64Array} out at least `count` numbers, by blade index
 */
export function caughtByOwn(own, count, fullArea, out) {
  // Summed in units and divided once, so that no rounding builds up per point.
  const full = fullArea * UNITS_PER_MM2;
  out.fill(0, 0, count);
  for (let n = 0; n < own.count; n++) out[own.owner[n]] += own.lit[n];
  for (let k = 0; k < count; k++) out[k] /= full;
}

/** @param {OwnIndex} own */
export function clearOwn(own) {
  for (let n = 0; n < own.count; n++) own.head[(own.cell[n] / LEVELS) | 0] = -1;
  own.count = 0;
}

/**
 * Light the plant's other leaves lose to a blade that is not in the map yet, or would regain without one that was in
 * it when `own` was filled.
 * @param {OwnIndex} own
 * @param {LightMap} map
 * @param {Blades} blades
 * @param {number} at
 * @param {number} [index] of the blade among those given to fillOwn, whose own points are left out; any number beyond
 *   them for another one in the map, -1 for one not in the map
 * @returns {number} mm²
 */
export function takenFromOwn({ head, next, cell, lit, owner }, map, blades, at, index = -1) {
  const scale = index >= 0 ? perUnit(map) : -perUnit(map);
  let taken = 0;
  for (let i = at; i < at + BLADE_POINTS; i++) {
    const column = (blades[i] / LEVELS) | 0;
    // Points of the blade that share a column shade together, so each column is visited once.
    let seen = false;
    for (let j = at; j < i; j++) seen ||= ((blades[j] / LEVELS) | 0) === column;
    if (seen) continue;
    for (let n = head[column]; n >= 0; n = next[n]) {
      if (owner[n] === index) continue;
      let depth = 0;
      for (let j = i; j < at + BLADE_POINTS; j++) {
        if (((blades[j] / LEVELS) | 0) !== column) continue;
        if (blades[j] > cell[n]) depth += blades[j + BLADE_POINTS];
        else if (blades[j] === cell[n]) depth += blades[j + BLADE_POINTS] / 2;
      }
      if (depth > 0) taken += lit[n] * Math.abs(Math.expm1(scale * depth));
    }
  }
  return taken / UNITS_PER_MM2;
}

/** Units of the blade at `at` above the middle of `cell`, a cell of `column`. */
function unitsAbove(blades, at, column, cell) {
  let units = 0;
  for (let i = at; i < at + BLADE_POINTS; i++) {
    if (((blades[i] / LEVELS) | 0) !== column) continue;
    if (blades[i] > cell) units += blades[i + BLADE_POINTS];
    else if (blades[i] === cell) units += blades[i + BLADE_POINTS] / 2;
  }
  return units;
}

/**
 * Light the plant's other leaves would lose to a blade that moves, against having none: as takenFromOwn, but where the
 * blade will lie, while the map and `own` hold it where it lies now.
 * @param {OwnIndex} own
 * @param {LightMap} map
 * @param {Blades} now holds the blade at `at` as it is in the map
 * @param {number} at
 * @param {Blades} later holds it as it will be
 * @param {number} laterAt where in `later`
 * @param {number} index as for takenFromOwn, of a blade in the map
 * @returns {number} mm²
 */
export function takenOnceMoved({ head, next, cell, lit, owner }, map, now, at, later, laterAt, index) {
  const scale = perUnit(map);
  let taken = 0;
  for (let i = laterAt; i < laterAt + BLADE_POINTS; i++) {
    const column = (later[i] / LEVELS) | 0;
    let seen = false;
    for (let j = laterAt; j < i; j++) seen ||= ((later[j] / LEVELS) | 0) === column;
    if (seen) continue;
    for (let n = head[column]; n >= 0; n = next[n]) {
      if (owner[n] === index) continue;
      const above = unitsAbove(later, laterAt, column, cell[n]);
      if (above === 0) continue;
      const without = lit[n] * Math.exp(scale * unitsAbove(now, at, column, cell[n]));
      taken -= without * Math.expm1(-scale * above);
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
  // Its own layer, the top one, counts by half.
  for (let i = 0; i < map.shade.length; i++) map.shade[i] += i % LEVELS === LAYERS ? units : 2 * units;
  map.changes++;
  map.changedAt.fill(map.changes);
}

/**
 * Writes into `out` the share of light that reaches the floor, per column (index iy * nx + ix).
 * @param {LightMap} map
 * @param {Float32Array} out nx * ny numbers
 */
export function groundLight(map, out) {
  if (out.length !== map.nx * map.ny) {
    throw new Error(`groundLight: out has ${out.length} entries; give nx * ny = ${map.nx * map.ny}`);
  }
  for (let column = 0; column < out.length; column++) out[column] = transmitted(map, map.shade[column * LEVELS]);
}
