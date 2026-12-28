// What a plant's step looks through (plant.mjs): its living leaves and flowers, and its places with and without a
// project, kept in step with the string. Also the change of the string itself, which refills all that is derived from
// it. Pure module apart from the plant it changes.

import { SIZE, VALUE_STRIDE } from './slots.mjs';
import { indexShoots, isAlive, isLivingShoot, retain } from './string.mjs';

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./species.mjs').PlantSymbol} PlantSymbol */
/** @typedef {import('./species.mjs').SpeciesSymbol} SpeciesSymbol */
/** @typedef {import('./species.mjs').Leaf} Leaf */
/** @typedef {import('./species.mjs').Flower} Flower */
/** @typedef {import('./species.mjs').Stem} Stem */
/** @typedef {import('./species.mjs').Project} Project */
/** @typedef {import('./string.mjs').Shoot} Shoot */
/** @typedef {import('./plant.mjs').Plant} Plant */

/**
 * What a step looks through, derived from the string and kept in step with it. Leaves and flowers stand apart, as only
 * leaves have light. A plant that is not `flowering` has none of what concerns flowers, one that is not `stemmed` none
 * of what concerns stem pieces, and nothing looks there.
 * @typedef {object} PlantIndex
 * @property {Leaf[]} leaves the living leaves, shoot by shoot in birth order
 * @property {number[]} slots of those leaves
 * @property {number} leafArea their summed area, in full-size leaves
 * @property {Flower[]} flowers the living flowers, in the same order
 * @property {number[]} flowerSlots
 * @property {number} flowerSize their summed size
 * @property {number} stemSize summed size of the living stem pieces
 * @property {Stem[] | null} bare those of them with nothing living on them, or null until barePieces is asked for them
 * @property {Shoot[]} bareShoots those of which only the tip is left (GF60), once retire of losses.mjs has seen them
 * @property {number[]} starts per living shoot (isLivingShoot of string.mjs) the entry in `leaves` of its oldest living
 *   leaf, or where it would stand; then the number of leaves
 * @property {number[]} flowerStarts the same for `flowers`
 * @property {Shoot[]} shoots those living shoots
 * @property {number[]} youngest entries of leaves and flowers, youngest first: k in `leaves`, or leaves.length + k in
 *   `flowers`
 * @property {Project[]} projects every option of a place that would build a leaf
 * @property {number[]} projectSlots their slots
 * @property {Project[]} flowerProjects those that would build a flower
 * @property {Project[]} stemProjects those that would build a stem piece
 * @property {number[]} otherSlots the slots of the last two
 * @property {number} choices places with several options
 * @property {{symbol: SpeciesSymbol, shoot: Shoot}[]} idle places without one
 * @property {Species | null} refusedBy the species whose rules the idle places have refused; null before they were
 *   asked
 * @property {boolean} appended whether projects were added since it was built. They stand last in the lists of
 *   projects, not in string order, by which plants pay
 */

// A leaf's birth, end and fading change a plant's lists. They are refilled in place, as new ones at every change were
// half of the garbage of a step. Leaves are read as little as possible, as each lies elsewhere in memory.

/** @returns {PlantIndex} */
export const createIndex = () => ({
  leaves: [], slots: [], leafArea: 0, flowers: [], flowerSlots: [], flowerSize: 0, stemSize: 0, bare: null,
  bareShoots: [], starts: [0], flowerStarts: [0], shoots: [], youngest: [], projects: [], projectSlots: [],
  flowerProjects: [], stemProjects: [], otherSlots: [], choices: 0, idle: [], refusedBy: null, appended: false,
});

/** Scratch: by entry of `youngest` the seq of its organ, as the objects lie apart in memory. */
let seqs = new Float64Array(64);

/** Enters organ `entry`, the last one so far, into `youngest`. */
function enterYoungest(youngest, entry, seq) {
  if (entry === seqs.length) {
    const longer = new Float64Array(2 * entry);
    longer.set(seqs);
    seqs = longer;
  }
  seqs[entry] = seq;
  let k = entry;
  for (; k > 0 && seqs[youngest[k - 1]] < seq; k--) youngest[k] = youngest[k - 1];
  youngest[k] = entry;
}

/** Refills what the index holds of the living flowers, and enters them into `youngest`, which holds the leaves. */
function indexFlowers({ index }) {
  const { shoots, leaves, flowers, flowerSlots, flowerStarts, youngest } = index;
  let count = 0;
  let size = 0;
  for (let s = 0; s < shoots.length; s++) {
    flowerStarts[s] = count;
    for (const flower of shoots[s].flowers) {
      if (!isAlive(flower)) continue;
      flowers[count] = flower;
      flowerSlots[count] = flower.slot;
      enterYoungest(youngest, leaves.length + count++, flower.seq);
      size += flower.size;
    }
  }
  flowerStarts[shoots.length] = count;
  flowerStarts.length = shoots.length + 1;
  flowers.length = count;
  flowerSlots.length = count;
  index.flowerSize = size;
}

/**
 * Refills the part of the index that the end of a leaf, flower or stem piece changes.
 * @param {Plant} plant its index is changed in place
 */
export function indexOrgans(plant) {
  const { shoots, index, values, flowering, stemmed } = plant;
  // Of a plant with leaves alone the living shoots are those with a living leaf.
  const leavesOnly = !flowering && !stemmed;
  const { leaves, slots, starts, youngest, bareShoots } = index;
  let count = 0;
  let area = 0;
  let living = 0;
  let bare = 0;
  for (const shoot of shoots) {
    const first = count;
    for (const leaf of shoot.leaves) {
      if (!isAlive(leaf)) continue;
      leaves[count] = leaf;
      slots[count] = leaf.slot;
      area += values[leaf.slot * VALUE_STRIDE + SIZE];
      enterYoungest(youngest, count++, leaf.seq);
    }
    if (count === first && (leavesOnly || !isLivingShoot(shoot))) {
      if (shoot.others.length > 0) bareShoots[bare++] = shoot;
      continue;
    }
    index.shoots[living] = shoot;
    starts[living++] = first;
  }
  starts[living] = count;
  starts.length = living + 1;
  bareShoots.length = bare;
  leaves.length = count;
  slots.length = count;
  youngest.length = count;
  index.leafArea = area;
  index.shoots.length = living;
  if (stemmed) {
    index.stemSize = plant.pieces.reduce((sum, piece) => (isAlive(piece) ? sum + piece.size : sum), 0);
    index.bare = null;
  }
  if (flowering) indexFlowers(plant);
}

/**
 * @param {Plant} plant
 * @param {Stem} piece one of its stem pieces
 * @returns {boolean} whether a living stem piece, flower or leaf stands on it with no other piece between
 */
export function bears({ leaves, flowers, pieces }, piece) {
  const stands = (organ) => organ.below === piece && isAlive(organ);
  return pieces.some(stands) || flowers.some(stands) || leaves.some(stands);
}

/**
 * @param {Plant} plant its index keeps the answer until an organ comes or goes
 * @returns {readonly Stem[]} its living stem pieces with nothing living on them
 */
export function barePieces(plant) {
  plant.index.bare ??= plant.pieces.filter((piece) => isAlive(piece) && !bears(plant, piece));
  return plant.index.bare;
}

/**
 * @param {Plant} plant
 * @returns {boolean} whether a leaf, flower or stem piece of it lives, by its index (GF36). `plant.dead` tells whether
 *   the plant does, which can outlive all of them (GF60)
 */
export const hasLivingOrgan = ({ index: { leaves, flowers, stemSize } }) =>
  leaves.length + flowers.length > 0 || stemSize > 0;

/** Takes entry `k` out of the lists of the leaves or of the flowers. */
function removeEntry(organs, slots, starts, k) {
  organs.splice(k, 1);
  slots.splice(k, 1);
  for (let s = 0; s < starts.length; s++) if (starts[s] > k) starts[s]--;
}

/** The summed size of the organs in those slots, in their order, as indexOrgans sums it. */
function sumSizes(values, slots) {
  let size = 0;
  for (const slot of slots) size += values[slot * VALUE_STRIDE + SIZE];
  return size;
}

/**
 * Takes a leaf or flower that has just ended out of the index, for a fraction of what indexOrgans costs. Its shoot must
 * live on, and no stem piece may have ended with it.
 * @param {Plant} plant its index is changed in place
 * @param {Leaf | Flower} organ
 */
export function removeOrgan({ index, values }, organ) {
  const { leaves, slots, starts, flowers, flowerSlots, flowerStarts, youngest } = index;
  const isLeaf = organ.kind === 'L';
  const k = (isLeaf ? leaves : flowers).indexOf(organ);
  const entry = isLeaf ? k : leaves.length + k;
  let count = 0;
  for (const other of youngest) if (other !== entry) youngest[count++] = other > entry ? other - 1 : other;
  youngest.length = count;
  if (isLeaf) {
    removeEntry(leaves, slots, starts, k);
    index.leafArea = sumSizes(values, slots);
  } else {
    removeEntry(flowers, flowerSlots, flowerStarts, k);
    index.flowerSize = sumSizes(values, flowerSlots);
  }
  // The piece it stood on may be bare now.
  index.bare = null;
}

/**
 * Refills the whole index, after which every idle place is asked again.
 * @param {Plant} plant its index is changed in place
 */
export function indexPlant(plant) {
  indexOrgans(plant);
  indexPlaces(plant);
}

/**
 * Refills the part of the index that concerns places, after which every idle one is asked again.
 * @param {Plant} plant its index is changed in place
 */
export function indexPlaces(plant) {
  const { shoots, index, flowering, stemmed } = plant;
  const { projects, projectSlots, flowerProjects, stemProjects, otherSlots, idle } = index;
  let placed = 0;
  let placedFlowers = 0;
  let placedPieces = 0;
  let choices = 0;
  let waiting = 0;
  for (const shoot of shoots) {
    for (const symbol of shoot.others) {
      if (symbol.project) {
        if (symbol.project.next !== null) choices++;
        for (let project = symbol.project; project !== null; project = project.next) {
          if (project.kind === 'F') {
            otherSlots[placedFlowers + placedPieces] = project.slot;
            flowerProjects[placedFlowers++] = project;
          } else if (project.kind === 'T') {
            otherSlots[placedFlowers + placedPieces] = project.slot;
            stemProjects[placedPieces++] = project;
          } else {
            projects[placed] = project;
            projectSlots[placed++] = project.slot;
          }
        }
      } else if (waiting < idle.length) {
        idle[waiting].symbol = symbol;
        idle[waiting++].shoot = shoot;
      } else {
        idle[waiting++] = { symbol, shoot };
      }
    }
  }
  projects.length = placed;
  projectSlots.length = placed;
  if (flowering) flowerProjects.length = placedFlowers;
  if (stemmed) stemProjects.length = placedPieces;
  if (flowering || stemmed) otherSlots.length = placedFlowers + placedPieces;
  index.choices = choices;
  idle.length = waiting;
  index.refusedBy = null;
  index.appended = false;
}

/**
 * Sets the plant's string and refills what is derived from it.
 * @param {Plant} plant changed in place
 * @param {PlantSymbol[]} symbols
 */
export function rewrite(plant, symbols) {
  plant.symbols = symbols;
  indexShoots(symbols, plant.shoots);
  let count = 0;
  let flowerCount = 0;
  for (const shoot of plant.shoots) {
    for (const leaf of shoot.leaves) plant.leaves[count++] = leaf;
    if (plant.flowering) for (const flower of shoot.flowers) plant.flowers[flowerCount++] = flower;
  }
  plant.leaves.length = count;
  if (plant.flowering) plant.flowers.length = flowerCount;
  if (plant.stemmed) plant.pieces = /** @type {Stem[]} */ (symbols.filter(({ kind }) => kind === 'T'));
  indexPlant(plant);
  plant.poseStale = true;
}

/**
 * Takes places out of the string, for a fraction of what `rewrite` costs: organs, shoots and what is below them stay.
 * @param {Plant} plant changed in place, its organs indexed
 * @param {readonly SpeciesSymbol[]} places
 */
export function removePlaces(plant, places) {
  const remains = (symbol) => !places.includes(symbol);
  retain(plant.symbols, remains);
  for (const { others } of plant.shoots) retain(others, remains);
  // One without a living organ is bare only while it has a place.
  retain(plant.index.bareShoots, ({ others }) => others.length > 0);
  indexPlaces(plant);
}

/**
 * Enters the options a place was just given. They stand last, so the index is `appended` until the next indexPlant.
 * @param {PlantIndex} index changed in place
 * @param {SpeciesSymbol} place with its `project`
 */
export function addPlace(index, { project: first }) {
  index.appended = true;
  if (first.next !== null) index.choices++;
  for (let project = first; project !== null; project = project.next) {
    if (project.kind === 'L') {
      index.projects.push(project);
      index.projectSlots.push(project.slot);
      continue;
    }
    (project.kind === 'F' ? index.flowerProjects : index.stemProjects).push(project);
    index.otherSlots.push(project.slot);
  }
}
