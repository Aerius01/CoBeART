// What things are worth to a plant: the prices of energy and water, the wish for seeds, and what a leaf, flower, piece
// or ring brings for ever, discounted. Numbers and a species in, numbers out. Units as in species.mjs. Pure module.

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {{value: number, rate: number}} Price what a unit is worth, and the discount per s */
/** @typedef {{energy: Price, water: Price}} Prices water's value is in energy per water */

/** How fast a price falls as what there is grows against what is needed. */
const PRICE_FALL = 2;
/** The ratio above which a price no longer changes; so it stays above 0 even with a floor of 0, as it is divided by. */
const PLENTY = 20;

/** @returns {Price} */
function priceOf(have, need, floor, { rate, hunger }) {
  // Nothing needed is plenty, whatever there is.
  const met = need > 0 ? Math.min(PLENTY, have / need) : PLENTY;
  const want = Math.exp(1 - PRICE_FALL * met);
  return { value: floor + want, rate: rate + hunger * want };
}

/**
 * @param {Readonly<Species>} species
 * @param {{energy: number, income: number, upkeep: number, supply: number, wanted: number}} state energy held,
 *   income and upkeep per s, water per s that the plant could bring and that it wants
 * @returns {Prices} of the moment
 */
export function pricesOf({ mind, leaf }, { energy, income, upkeep, supply, wanted }) {
  const water = priceOf(supply, wanted, mind.water_floor, mind);
  return {
    energy: priceOf(energy + income * mind.horizon_s, upkeep * mind.horizon_s, mind.energy_floor, mind),
    // A unit of water is worth the energy that a leaf makes with it.
    water: { value: water.value * leaf.income / leaf.water, rate: water.rate },
  };
}

/**
 * @param {Prices | null} usual the averaged prices so far, null before the first
 * @param {Prices} now
 * @param {number} dt s since `usual`
 * @param {number} memory_s after which a lasting change has arrived by 1 - 1/e
 * @returns {Prices} new
 */
export function averaged(usual, now, dt, memory_s) {
  const from = usual ?? now;
  const share = 1 - Math.exp(-dt / memory_s);
  const blend = (a, b) => ({ value: a.value + share * (b.value - a.value), rate: a.rate + share * (b.rate - a.rate) });
  return { energy: blend(from.energy, now.energy), water: blend(from.water, now.water) };
}

/**
 * The wish for seeds: an S-curve that falls as flowers meet what the leaves can feed.
 * @param {Readonly<Species>} species
 * @param {number} leafArea of the plant, in full-size leaves
 * @param {number} flowers the others, built or being paid
 * @returns {number} the need for one more flower, 1 when there is none yet; 0 without leaves
 */
export function seedNeed({ flower, seed }, leafArea, flowers) {
  if (leafArea === 0) return 0;
  const met = flowers * flower.seed_rate / (seed.wish * leafArea);
  return (1 + Math.exp(-seed.offset)) / (1 + Math.exp(seed.steepness * met - seed.offset));
}

/** Energy per s that a flower takes: its upkeep and the seeds it makes. */
const usedByFlower = ({ flower, seed }) => flower.upkeep + flower.seed_rate * seed.cost;

/** What something `delay` s away is worth now. */
const later = (rate, delay) => (1 + rate) ** -delay;

/** What a flow that never ends is worth. */
const forEver = ({ value, rate }, perSecond) => value * perSecond / rate;

/**
 * @param {Readonly<Species>} species
 * @param {Prices} prices
 * @param {number} light share
 * @returns {boolean} whether photosynthesis earns more than the extra water it uses
 */
export const leafPays = ({ leaf }, { energy, water }, light) =>
  energy.value * leaf.income * light > water.value * leaf.water * leaf.photo_share;

/**
 * @param {Readonly<Species>} species
 * @param {Prices} prices
 * @param {number} light share
 * @param {number} delay s until it works
 * @returns {number} of one leaf of the species, without what it costs to build
 */
export function leafWorth({ leaf }, { energy, water }, light, delay) {
  const drunk = leaf.water * leaf.photo_share;
  const photo = forEver(energy, leaf.income * light) - forEver(water, drunk);
  const always = forEver(energy, leaf.upkeep) + forEver(water, leaf.water - drunk);
  // A leaf whose photosynthesis does not pay leaves it off, and costs its upkeep all the same.
  return leaf.size * (Math.max(0, photo) - always) * later(energy.rate, delay);
}

/**
 * @param {Readonly<Species>} species
 * @param {Prices} prices
 * @param {{need: number, light: number, taken: number, delay: number}} flower `need` from seedNeed, `light` share,
 *   `taken` the light the plant's own leaves lose to it, in leaves of the species, `delay` s until it works
 * @returns {number} without what it costs to build
 */
export function flowerWorth(species, { energy, water }, { need, light, taken, delay }) {
  const { flower, leaf } = species;
  const used = usedByFlower(species);
  // The wish has its own worth, which the price of energy does not scale: plenty of energy makes flowers cheap.
  const met = flower.worth * need * light * (flower.cost + used / energy.rate);
  const costs = forEver(energy, used + leaf.income * leaf.size * taken) + forEver(water, flower.water);
  return (met - costs) * later(energy.rate, delay);
}

/**
 * @param {Readonly<Species>} species
 * @param {Prices} prices
 * @param {number} length_m of the piece
 * @returns {number} positive: what the piece uses for ever
 */
export const pieceBurden = ({ stem }, { energy, water }, length_m) =>
  length_m * (forEver(energy, stem.upkeep) + forEver(water, stem.water));

/**
 * @param {Readonly<Species>} species
 * @param {number} ring its number, from 1
 * @returns {number} energy to build it
 */
export const ringCost = ({ root }, ring) => root.cost * ring ** root.cost_power;

/**
 * @param {Readonly<Species>} species
 * @param {Prices} prices
 * @param {number} moreWater per s that the ring adds to the supply, before its own use is taken off
 * @param {number} delay s until it works
 * @returns {number} without what it costs to build
 */
export const ringWorth = ({ root }, { energy, water }, moreWater, delay) =>
  (forEver(water, moreWater - root.water) - forEver(energy, root.upkeep)) * later(water.rate, delay);

/**
 * The rank of a leaf in a water shortage.
 * @param {Readonly<Species>} species
 * @param {Prices} prices
 * @param {number} light share
 * @returns {number} worth per s and per water used
 */
export const leafWorthPerWater = ({ leaf }, { energy }, light) =>
  energy.value * (leaf.income * light - leaf.upkeep) / leaf.water;

/**
 * The rank of a flower in a water shortage.
 * @param {Readonly<Species>} species
 * @param {Prices} prices
 * @param {{need: number, light: number}} flower `need` from seedNeed with this one not counted, `light` share
 * @returns {number} worth per s and per water used
 */
export function flowerWorthPerWater(species, { energy }, { need, light }) {
  const { flower } = species;
  return need * light * flower.worth * (flower.cost * energy.rate + usedByFlower(species)) / flower.water;
}
