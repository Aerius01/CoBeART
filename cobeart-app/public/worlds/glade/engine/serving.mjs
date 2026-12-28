// Whom a plant serves first when its water or its energy cannot cover all (GF11, GF27): its leaves, flowers and stem
// pieces in the order of what they are worth for what they use. Reckoned only in such a turn. Pure module: apart from
// its scratch it changes nothing.
//
// One measure holds for both resources, at usual prices (GF34). What an organ is worth per unit of the scarce one is
//   (what it yields per s - what it uses per s of the other resource, at its price) / what it uses per s of this one.
// A leaf yields its income at the light it would catch full grown, if that is worth its water for photosynthesis, and
// uses that water only then. A flower yields its share of the need to reproduce, that is, its cost and all it uses as a
// flow (GF5), less the energy for its seeds, which it needs only to yield. A stem piece yields nothing itself. It comes
// as early as the first of what stands on it and of what could still grow there.
//
// What could still grow counts as if it stood already, less what is left to pay for it as a flow at the interest of
// energy, and with what its own new stem piece uses. Its light is what the last decision read for the option, as the
// options of this turn are valued only after everyone is served; the need and the light of a flower are those of now.
// Places not asked yet, which a new piece has for one turn, count for nothing.

import { BLADE_STRIDE, bladeArea, litShare } from './light.mjs';
import { paysPhoto } from './needs.mjs';
import { lightOnceGrown, litOnceGrown, potential } from './plant-light.mjs';
import { leftFor } from './projects.mjs';
import { bloomFlow, bloomSize, needForOption, needToBloom } from './reproduction.mjs';
import { seedCostOf } from './seeds.mjs';
import { LIGHT, VALUE_STRIDE } from './slots.mjs';
import { stemOf } from './species.mjs';
import { isAlive } from './string.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').Leaf} Leaf */
/** @typedef {import('./species.mjs').Flower} Flower */
/** @typedef {import('./species.mjs').Stem} Stem */
/** @typedef {import('./economy.mjs').Prices} Prices */
/** @typedef {import('./plant.mjs').Plant} Plant */
/** @typedef {import('./plant.mjs').Surroundings} Surroundings */
/** @typedef {'water' | 'upkeep'} Scarce what a store cannot cover, as the flows of an organ name it */

/**
 * An entry stands for an organ of a plant: k for a leaf and leaves.length + k for a flower, as in `youngest` of its
 * index, and after all of these k for entry k of `plant.pieces`, dead ones included.
 * @param {Plant} plant
 * @param {number} entry
 * @returns {Leaf | Flower | Stem}
 */
export function organAt({ pieces, index: { leaves, flowers } }, entry) {
  if (entry < leaves.length) return leaves[entry];
  const k = entry - leaves.length;
  return k < flowers.length ? flowers[k] : pieces[k - flowers.length];
}

/** The entry after all organs, which stands for the roots. */
export const rootsEntry = ({ pieces, index: { leaves, flowers } }) => leaves.length + flowers.length + pieces.length;

// Scratch, which carries nothing from one call to the next.
/** By entry what the organ is worth per unit. */
let worth = new Float64Array(64);
/** @type {number[]} */
const order = [];
/** @type {Map<Stem, number>} */
const entryOf = new Map();

const byWorth = (a, b) => (worth[a] === worth[b] ? 0 : worth[b] > worth[a] ? 1 : -1);

/** One that uses none of the scarce resource misses nothing, but what it is worth still keeps the piece below it. */
const perUse = (net, use) => (use > 0 ? net / use : net > 0 ? Infinity : -Infinity);

/**
 * What an organ is worth per unit it uses of the scarce resource.
 * @param {Species} species
 * @param {Prices} usual
 * @param {Scarce} scarce
 * @param {{kind: 'L' | 'F', size: number}} organ
 * @param {number} light of a leaf what it would catch full grown, in fully lit full-size leaves; of a flower the share
 *   of its disc that is lit, times the need for it
 * @param {number} cost energy per s to take off for building it
 * @param {number} stemSize of the piece to be built with it, 0 without one
 * @returns {number}
 */
function worthPerUse(species, { water, energy }, scarce, { kind, size }, light, cost, stemSize) {
  let gain;
  let waterUse;
  let upkeep;
  if (kind === 'L') {
    const { flows } = species.organs.leaf;
    const extra = flows.photoWater * size;
    const pays = paysPhoto({ water, energy }, flows, light, extra);
    gain = pays ? energy.value * flows.income * light : 0;
    waterUse = flows.water * size + (pays ? extra : 0);
    upkeep = flows.upkeep * size;
  } else {
    const { flows } = species.organs.flower;
    const forSeeds = species.reproduction.seed_rate * seedCostOf(species);
    gain = (light * bloomFlow(species, energy.interest) - energy.value * forSeeds) * size;
    waterUse = flows.water * size;
    upkeep = flows.upkeep * size;
  }
  if (stemSize > 0) {
    const { flows } = stemOf(species);
    waterUse += flows.water * stemSize;
    upkeep += flows.upkeep * stemSize;
  }
  gain -= energy.value * cost;
  return scarce === 'water' ? perUse(gain - energy.value * upkeep, waterUse) :
    perUse(gain - water.value * waterUse, upkeep);
}

/** Lets the piece `below` come as early as something on it that is worth `most`. */
function carry(below, most) {
  if (below === null) return;
  const entry = entryOf.get(below);
  if (most > worth[entry]) worth[entry] = most;
}

/** Values the leaves and flowers and tells the pieces below them. */
function valueOrgans(plant, species, around, scarce, bloom) {
  const { blades, usual, index: { leaves, flowers, slots, shoots, flowerStarts } } = plant;
  for (let k = 0; k < leaves.length; k++) {
    const leaf = leaves[k];
    // One just built, or still inside a sheath, has no light yet.
    const light = bladeArea(blades, slots[k] * BLADE_STRIDE) > 0 ? potential[k] :
      lightOnceGrown(plant, species, around, leaf);
    worth[k] = worthPerUse(species, usual, scarce, leaf, light, 0, 0);
    carry(leaf.below, worth[k]);
  }
  if (flowers.length === 0) return;
  for (let s = 0; s < shoots.length; s++) {
    for (let k = flowerStarts[s]; k < flowerStarts[s + 1]; k++) {
      const flower = flowers[k];
      const light = needToBloom(plant, species, bloom - flower.size) *
        litOnceGrown(plant, around, flower);
      const entry = leaves.length + k;
      worth[entry] = worthPerUse(species, usual, scarce, flower, light, 0, 0);
      carry(flower.below, worth[entry]);
    }
  }
}

/** Tells the pieces what `projects`, the open options of one kind, could still put on them. */
function valueProspects(plant, species, { map }, scarce, bloom, projects) {
  const { blades, values, usual } = plant;
  for (const project of projects) {
    const { place: { below }, slot, builds, serves } = project;
    if (below === null) continue;
    const light = serves.kind === 'L' ? values[slot * VALUE_STRIDE + LIGHT] :
      needForOption(plant, species, project, bloom) * litShare(map, blades, slot * BLADE_STRIDE, false);
    const cost = leftFor(plant, species, project) * usual.energy.interest;
    carry(below, worthPerUse(species, usual, scarce, serves, light, cost, builds.kind === 'T' ? builds.size : 0));
  }
}

/**
 * The living organs of the plant in the order in which they are served when their water, or the energy for their
 * upkeep, is short. Of two worth the same the piece comes before what stands on it, and then the younger leaf or flower
 * first.
 * @param {Plant} plant with its usual prices
 * @param {Species} species
 * @param {Surroundings} around with the plant's blades in its map, which is left as it was, as last read by readLight
 * @param {Scarce} scarce
 * @returns {readonly number[]} entries as organAt takes them, valid until the next call
 */
export function orderByWorth(plant, species, around, scarce) {
  const { pieces, index: { leaves, flowers, youngest, projects, flowerProjects, stemProjects } } = plant;
  const first = leaves.length + flowers.length;
  const count = rootsEntry(plant);
  if (count > worth.length) worth = new Float64Array(2 * count);
  order.length = 0;
  for (let i = 0; i < pieces.length; i++) {
    if (!isAlive(pieces[i])) continue;
    entryOf.set(pieces[i], first + i);
    worth[first + i] = -Infinity;
    order.push(first + i);
  }
  for (const entry of youngest) order.push(entry);
  const bloom = bloomSize(plant);
  valueOrgans(plant, species, around, scarce, bloom);
  if (entryOf.size > 0) {
    for (const options of [projects, flowerProjects, stemProjects]) {
      valueProspects(plant, species, around, scarce, bloom, options);
    }
    // From the ends inwards: a piece comes after the one it stands on.
    for (let i = pieces.length - 1; i >= 0; i--) if (isAlive(pieces[i])) carry(pieces[i].below, worth[first + i]);
    entryOf.clear();
  }
  // Stable, so that ties keep the order they were entered in.
  return order.sort(byWorth);
}
