// How a plant values what it could build, and how its energy is shared out. Water is in units of water, energy in
// full-size leaf costs, time in seconds.

/** @typedef {{value: number, interest: number}} Price worth of a unit now, and the discount rate of its future, 1/s */
/** @typedef {{energy: Price, water: Price}} Prices */
/** @typedef {{perEnergy: number, perWater: number}} PresentValues of an endless flow of one unit per second */
/**
 * @typedef {object} LeafFlows per second of a full-size leaf
 * @property {number} income energy made in full light
 * @property {number} photoWater water used only while photosynthesizing
 * @property {number} water water always needed
 * @property {number} upkeep energy
 */
/**
 * @typedef {object} OrganFlows per second of a flower or stem piece of size 1
 * @property {number} water
 * @property {number} upkeep energy
 */
/**
 * @typedef {object} Offer
 * @property {number} ratio return of the project
 * @property {number} left energy still to pay
 * @property {number} rate most energy per s it can take
 */

/**
 * What a resource is worth and at what interest, from its supply over demand. Both fall as exp(1 - 2x). The caller
 * scales the water value by leaf income over leaf water, so that at value 1 a fully lit leaf just earns its water.
 * @param {number} x supply over demand
 * @param {number} deadly how much more than a plain resource a shortage of it is worth
 * @param {number} floor value when plentiful
 * @param {{base: number, hunger: number}} rates interest, 1/s
 * @returns {Price}
 */
export function price(x, deadly, floor, rates) {
  const hunger = Math.exp(1 - 2 * x);
  return { value: floor + (1 + deadly) * hunger, interest: rates.base + rates.hunger * hunger };
}

/**
 * Today's share of a yield that starts `delay` seconds from now.
 * @param {number} interest 1/s
 * @param {number} delay s
 * @returns {number}
 */
export const delayFactor = (interest, delay) => (1 + interest) ** -delay;

/**
 * What a flow of one unit per second is worth now if it starts `delay` seconds from now and never ends.
 * @param {Prices} prices
 * @param {number} delay s
 * @returns {PresentValues}
 */
export const presentValues = ({ energy, water }, delay) => ({
  perEnergy: (energy.value / energy.interest) * delayFactor(energy.interest, delay),
  perWater: (water.value / water.interest) * delayFactor(water.interest, delay),
});

/**
 * Present value of a leaf: its yield for ever, each flow priced and discounted by its own resource. Photosynthesis
 * counts only if it pays.
 * @param {PresentValues} worth of the flows from the moment the leaf starts to yield
 * @param {LeafFlows} flows
 * @param {number} light what it catches less what it takes from its own plant, in fully lit full-size leaves
 * @param {number} size leaf area in full-size leaves
 * @returns {number}
 */
export function yieldWorth({ perEnergy, perWater }, flows, light, size) {
  const photo = perEnergy * flows.income * light - perWater * flows.photoWater * size;
  return Math.max(0, photo) - perEnergy * flows.upkeep * size - perWater * flows.water * size;
}

/**
 * Present value of a flower, which has no income: its worth to the plant less what it uses, and what its shade takes
 * from the plant's own leaves, for ever.
 * @param {PresentValues} worth of the flows from the moment the flower is built
 * @param {import('./species.mjs').FlowerOrgan} organ
 * @param {number} size
 * @param {number} lost energy per s the plant's leaves would make without its shade
 * @returns {number}
 */
export const flowerWorth = ({ perEnergy, perWater }, { flows, worth }, size, lost) =>
  (worth - perEnergy * flows.upkeep - perWater * flows.water) * size - perEnergy * lost;

/**
 * Present value of what a stem piece uses for ever. It yields nothing itself, so keeping it is worth what stands or
 * could grow on it less this.
 * @param {PresentValues} worth of the flows from the moment the piece is built
 * @param {import('./species.mjs').StemOrgan} organ
 * @param {number} size
 * @returns {number} at least 0
 */
export const stemBurden = ({ perEnergy, perWater }, { flows }, size) =>
  (perEnergy * flows.upkeep + perWater * flows.water) * size;

/**
 * Worth over the price of what is still to pay.
 * @param {number} worth
 * @param {number} left energy still to pay
 * @param {number} energyValue
 * @returns {number} Infinity when nothing is left to pay
 */
export const projectReturn = (worth, left, energyValue) => (left <= 0 ? Infinity : worth / (left * energyValue));

/**
 * Shares a store among the projects worth more than what they still cost, best return first (ties in the given
 * order), each at most at its building speed. Changes nothing it is given.
 * @param {number} store energy
 * @param {readonly Readonly<Offer>[]} projects
 * @param {number} dt s
 * @returns {number[]} energy paid to each project, in the given order
 */
export function payProjects(store, projects, dt) {
  const paid = new Array(projects.length).fill(0);
  const worthy = [];
  for (let i = 0; i < projects.length; i++) if (projects[i].ratio > 1) worthy.push(i);
  // Two infinite returns subtract to NaN, which sort treats as a tie.
  worthy.sort((a, b) => projects[b].ratio - projects[a].ratio);
  let held = store;
  for (const i of worthy) {
    const { left, rate } = projects[i];
    paid[i] = Math.min(left, rate * dt, held);
    held -= paid[i];
  }
  return paid;
}
