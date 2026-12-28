// Where a plant's blades lie in the light map and what they catch there (GM7, GM8): those of its living leaves and
// flowers, brought up to its age, and those its projects would have. It changes the light map and, in the plant, the
// packed blades and what says that they are settled.

import { MATURE_AGE } from './blade.mjs';
import {
  BLADE_STRIDE, bladeArea, caughtArea, caughtByOwn, enterBlade, fillOwn, fullLeafArea, litShare, placeBlade,
  placeFlower, takenFromOwn, takenOnceMoved,
} from './light.mjs';
import { GROWN, SETTLED, VALUE_STRIDE } from './slots.mjs';
import { anyGrows, createStand, elongationOf, isRising, shootOf, standOn } from './stems.mjs';
import { stemOf } from './species.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').SpeciesSymbol} SpeciesSymbol */
/** @typedef {import('./species.mjs').ShootSymbol} ShootSymbol */
/** @typedef {import('./species.mjs').ProducedOrgan} ProducedOrgan */
/** @typedef {import('./species.mjs').Stem} Stem */
/** @typedef {import('./species.mjs').ImaginedPiece} ImaginedPiece */
/** @typedef {import('./species.mjs').Project} Project */
/** @typedef {import('./light.mjs').Blades} Blades */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./plant.mjs').Surroundings} Surroundings */

// What readLight read last, in fully lit full-size leaves, for each living leaf by its entry in the plant's index.
/** The light it catches now. */
export let caught = new Float64Array(64);
/** The light it would catch full grown. */
export let potential = new Float64Array(64);

// Scratch, which carries nothing from one call to the next.
const stand = createStand();
/** The blade of a leaf not placed yet where it will lie full grown. */
const grownBlade = new Int32Array(BLADE_STRIDE);

function reserveScratch(count) {
  if (count <= caught.length) return;
  caught = new Float64Array(2 * count);
  potential = new Float64Array(2 * count);
}

/** By how much the leaves of the species are wider than those of the grass. */
const areaFactorOf = ({ organs: { leaf: { reference } } }) => reference.area_factor;

/**
 * @param {Species} species
 * @param {Pick<Surroundings, 'place'>} around
 * @returns {number} mm² that a full-size leaf of the plant shows from above, the unit of light
 */
export const fullAreaOf = (species, { place }) => fullLeafArea(place.mmPerModelMetre, areaFactorOf(species));

/**
 * @param {Species} species
 * @param {Pick<Surroundings, 'map' | 'own' | 'place'>} around its `own` filled with the plant's blades
 * @param {Blades} blades
 * @param {number} at
 * @param {number} [least] below which the caller needs no number: it then gets `least`, mostly at a tenth of the work
 * @returns {number} light in full-size leaves that a blade not yet in the map would add to the plant: what it catches,
 *   which for a flower is not income but what is seen of it, less what it takes from the plant's own leaves
 */
export function addedLight(species, around, blades, at, least = -Infinity) {
  const { map, own } = around;
  const full = fullAreaOf(species, around);
  const caughtMm2 = caughtArea(map, blades, at, false);
  if (caughtMm2 / full <= least) return least;
  return (caughtMm2 - takenFromOwn(own, map, blades, at)) / full;
}

/**
 * @param {Species} species
 * @param {Pick<Surroundings, 'map' | 'own' | 'place'>} around as for addedLight
 * @param {Blades} blades
 * @param {number} at
 * @returns {number} light in full-size leaves that the plant's own leaves would lose to a blade not yet in the map
 */
export const takenLight = (species, around, blades, at) =>
  takenFromOwn(around.own, around.map, blades, at) / fullAreaOf(species, around);

/**
 * Writes the blade of a leaf or flower as it will lie once it and every stem piece below it are full grown.
 * @param {Species} species
 * @param {Pick<Surroundings, 'map' | 'place'>} around
 * @param {ShootSymbol} shoot
 * @param {Stem | ImaginedPiece | null} below
 * @param {ProducedOrgan} organ
 * @param {number} enclosing_m of a leaf
 * @param {Blades} blades
 * @param {number} at
 */
export function placeGrown(species, { map, place }, shoot, below, organ, enclosing_m, blades, at) {
  const on = below === null ? shoot : standOn(shoot, below, Infinity, stemOf(species).elongation_age, stand);
  if (organ.kind === 'F') placeFlower(map, place, on, organ, species.organs.flower, Infinity, blades, at);
  else placeBlade(map, place, on, organ, MATURE_AGE, enclosing_m, areaFactorOf(species), blades, at);
}

/**
 * Writes the blade of an option of `place`: of the leaf or flower it builds, or of the one its stem piece is for.
 * @param {Species} species
 * @param {Pick<Surroundings, 'map' | 'place'>} around
 * @param {SpeciesSymbol} place
 * @param {Pick<Project, 'shoot' | 'builds' | 'serves' | 'enclosing_m'>} option
 * @param {Blades} blades
 * @param {number} at
 */
export function placeOption(species, around, place, { shoot, builds, serves, enclosing_m }, blades, at) {
  placeGrown(species, around, shoot, builds.kind === 'T' ? builds : place.below, serves, enclosing_m, blades, at);
}

/**
 * Moves the disc of a living flower in the light map to where it is now, and notes whether it still changes. `moved`
 * says that its plant, or what its species says of blades, has changed place or size.
 */
function updateFlower(plant, species, around, shoot, flower, elongationAge, moved) {
  const { blades, grownBlades, values, clock } = plant;
  const { map, place } = around;
  const organ = species.organs.flower;
  const at = flower.slot * BLADE_STRIDE;
  const age = clock - flower.birth;
  const grown = flower.slot * VALUE_STRIDE + GROWN;
  if (values[grown] === 0 || moved) {
    placeGrown(species, around, shoot, flower.below, flower, 0, grownBlades, at);
    values[grown] = bladeArea(grownBlades, at);
  }
  enterBlade(map, blades, at, -1);
  placeFlower(map, place, standOn(shoot, flower.below, clock, elongationAge, stand), flower, organ, age, blades, at);
  enterBlade(map, blades, at, 1);
  const isSettled = age >= organ.opening_age && !isRising(flower.below, clock, elongationAge);
  values[flower.slot * VALUE_STRIDE + SETTLED] = isSettled ? 1 : 0;
  if (!isSettled) plant.settled = false;
}

/**
 * Brings the plant's blades in the light map up to its age, and all of them and those of its projects to its size and
 * its species' shapes if one of these has changed. Without a step in between, a second call changes nothing.
 */
function updateBlades(plant, species, around) {
  const { map, place } = around;
  const { flowering, stemmed, clock } = plant;
  const areaFactor = areaFactorOf(species);
  const moved = plant.mmPerModelMetre !== place.mmPerModelMetre ||
    ((flowering || stemmed) && plant.shapes !== species.organs);
  if (plant.settled && !moved) return;
  const elongationAge = elongationOf(plant, species);
  plant.settled = !anyGrows(plant.pieces, clock, elongationAge);
  const { blades, grownBlades, values, index: { leaves, slots, starts, flowers, flowerSlots, flowerStarts, shoots } } =
    plant;
  // A leaf or flower that has settled is seen by its packed number alone, as its object lies elsewhere in memory.
  const changes = (slot) => moved || values[slot * VALUE_STRIDE + SETTLED] === 0;
  for (let s = 0; s < shoots.length; s++) {
    const { symbol: shoot } = shoots[s];
    for (let k = starts[s]; k < starts[s + 1]; k++) {
      if (!changes(slots[k])) continue;
      const leaf = leaves[k];
      const { slot, enclosing_m: enclosing, below } = leaf;
      const grown = slot * VALUE_STRIDE + GROWN;
      const at = slot * BLADE_STRIDE;
      enterBlade(map, blades, at, -1);
      if (values[grown] === 0 || moved) {
        placeGrown(species, around, shoot, below, leaf, enclosing, grownBlades, at);
        values[grown] = bladeArea(grownBlades, at);
      }
      const age = Math.min(MATURE_AGE, clock - leaf.birth);
      const on = standOn(shoot, below, clock, elongationAge, stand);
      placeBlade(map, place, on, leaf, age, enclosing, areaFactor, blades, at);
      enterBlade(map, blades, at, 1);
      const isSettled = age === MATURE_AGE && !isRising(below, clock, elongationAge);
      values[slot * VALUE_STRIDE + SETTLED] = isSettled ? 1 : 0;
      if (!isSettled) plant.settled = false;
    }
    if (!flowering) continue;
    for (let k = flowerStarts[s]; k < flowerStarts[s + 1]; k++) {
      if (changes(flowerSlots[k])) updateFlower(plant, species, around, shoot, flowers[k], elongationAge, moved);
    }
  }
  if (!moved) return;
  const { projects, flowerProjects, stemProjects } = plant.index;
  for (const list of [projects, flowerProjects, stemProjects]) {
    for (const project of list) {
      placeOption(species, around, project.place, project, blades, project.slot * BLADE_STRIDE);
    }
  }
  plant.mmPerModelMetre = place.mmPerModelMetre;
  if (flowering || stemmed) plant.shapes = species.organs;
}

/**
 * Reads into `potential` what the leaves on stem pieces that may still move would catch where they will stand full
 * grown, among the other blades as they are.
 */
function readRisen(plant, species, around) {
  const { map } = around;
  const { blades, grownBlades, values, index: { leaves } } = plant;
  for (let k = 0; k < leaves.length; k++) {
    const leaf = leaves[k];
    const at = leaf.slot * BLADE_STRIDE;
    // A leaf just built has no blade yet and counts for nothing.
    if (leaf.below === null || values[leaf.slot * VALUE_STRIDE + SETTLED] === 1 || bladeArea(blades, at) === 0) {
      continue;
    }
    enterBlade(map, blades, at, -1);
    potential[k] = caughtArea(map, grownBlades, at, false) / fullAreaOf(species, around);
    enterBlade(map, blades, at, 1);
  }
}

/**
 * @param {Plant} plant
 * @param {Species} species
 * @param {Pick<Surroundings, 'map' | 'place'>} around
 * @param {import('./species.mjs').Leaf} leaf a living one whose blade has no area yet, so that `potential` says 0
 * @returns {number} light in full-size leaves that it would catch full grown, among the other blades as they are
 */
export function lightOnceGrown(plant, species, around, leaf) {
  placeGrown(species, around, shootOf(plant, leaf).symbol, leaf.below, leaf, leaf.enclosing_m, grownBlade, 0);
  return caughtArea(around.map, grownBlade, 0, false) / fullAreaOf(species, around);
}

/**
 * What a living leaf or flower takes from the plant's own leaves, where it will lie full grown, or a plant would keep
 * what still grows and drop it once it is grown.
 * @param {Plant} plant
 * @param {Species} species
 * @param {Surroundings} around its `own` filled with the plant's blades
 * @param {number} slot of a living leaf or flower that updateBlades has placed
 * @param {number} index its entry in `leaves` of the plant's index; for a flower any number beyond them
 * @returns {number} light in full-size leaves
 */
export function takenOnceGrown({ blades, grownBlades, values }, species, around, slot, index) {
  const { map, own } = around;
  const at = slot * BLADE_STRIDE;
  const full = fullAreaOf(species, around);
  if (values[slot * VALUE_STRIDE + SETTLED] === 1) return takenFromOwn(own, map, blades, at, index) / full;
  return takenOnceMoved(own, map, blades, at, grownBlades, at, index) / full;
}

/**
 * The share of a living flower that is lit (GF30), its own shade left out: of its disc as it will lie full grown, among
 * the other blades as they are, or a plant would drop the flower of a stem that still rises out of the shade.
 * @param {Plant} plant its flowers in the light map
 * @param {Pick<Surroundings, 'map'>} around the map is left as it was
 * @param {import('./species.mjs').Flower} flower placed by updateBlades
 * @returns {number} from 0 to 1
 */
export function litOnceGrown({ blades, grownBlades, values }, { map }, flower) {
  const at = flower.slot * BLADE_STRIDE;
  if (values[flower.slot * VALUE_STRIDE + SETTLED] === 1) return litShare(map, blades, at, true);
  enterBlade(map, blades, at, -1);
  const lit = litShare(map, grownBlades, at, false);
  enterBlade(map, blades, at, 1);
  return lit;
}

/**
 * Enters the living leaves into `own` and reads into `caught` and `potential` what each catches.
 * @param {Plant} plant
 * @param {Species} species
 * @param {Pick<Surroundings, 'map' | 'own' | 'place'>} around
 */
export function readLight(plant, species, around) {
  const { map, own } = around;
  const { blades, values, index: { slots } } = plant;
  const count = slots.length;
  reserveScratch(count);
  fillOwn(own, map, blades, slots);
  caughtByOwn(own, count, fullAreaOf(species, around), caught);
  for (let k = 0; k < count; k++) potential[k] = caught[k];
  if (plant.settled) return;
  for (let k = 0; k < count; k++) {
    const area = bladeArea(blades, slots[k] * BLADE_STRIDE);
    if (area > 0) potential[k] *= values[slots[k] * VALUE_STRIDE + GROWN] / area;
  }
  if (plant.stemmed) readRisen(plant, species, around);
}

/**
 * The light part of a step, alone: updates the plant's blades in the light map and reads what they catch. A step
 * right after it finds the light as it would have without it.
 * @param {Plant} plant
 * @param {Species} species
 * @param {Pick<Surroundings, 'map' | 'own' | 'place'>} around
 */
export function refreshLight(plant, species, around) {
  updateBlades(plant, species, around);
  readLight(plant, species, around);
}
