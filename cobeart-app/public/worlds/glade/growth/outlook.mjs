// How a plant looks at the ground when it decides. As it is, the ground is no good judge: what is built drinks and
// dries it, and a drought passes. Judged by it, plants would build and lose the same thing for ever, or give up what is
// healthy. Pure module.

import { atBase, supplyWith } from './network.mjs';

/** @typedef {import('./tree.mjs').Around} Around */
/** @typedef {import('./tree.mjs').Soil} Soil */

/**
 * All that a decision may read of the ground, as plain numbers: a plant that sees the same ones again may rest.
 *
 * What is not built yet is judged by dried ground. By the ground as it is a new leaf looks cheap and well served where
 * the ground is poor; once it drinks, water gets dear and the pressure falls, it goes, the ground fills again, and it
 * is built anew for ever.
 *
 * Rings that stand are judged by full ground: near the least pressure no ring brings anything, and a short want would
 * cost a healthy one. A new ring must pay in both, or it would be dropped again.
 * @typedef {object} Outlook
 * @property {number} pressureToBuild of the ground, for what is not built yet
 * @property {number} now water per s that the plant could take up, from the ground as it is
 * @property {number} dried the same from dried ground
 * @property {number} driedMore with one ring more
 * @property {number} full the same from full ground, which still gives each plant only its present share
 * @property {number} fullMore with one ring more
 * @property {number} fullLess with one ring less
 */

/** Share of its wetness that the ground is taken to keep once more is built; full ground keeps its full pressure. */
const DRIED_BY_BUILDING = 0.75;

/** @param {Soil} soil @returns {Soil} */
const dried = (soil) => ({ ...soil, wetness: DRIED_BY_BUILDING * soil.wetness });

/** @param {Soil} soil @returns {Soil} */
const filled = (soil) => ({ ...soil, wetness: 1 });

/**
 * @param {import('./network.mjs').RootedTree} plant as serveWater left it
 * @param {Pick<Around, 'soil' | 'soilMore' | 'soilLess'>} around
 * @returns {Outlook}
 */
export function outlookOf(plant, { soil, soilMore, soilLess }) {
  const { rings } = plant;
  return {
    pressureToBuild: atBase(dried(soil).wetness),
    now: supplyWith(plant, soil, rings),
    dried: supplyWith(plant, dried(soil), rings),
    driedMore: supplyWith(plant, dried(soilMore), rings + 1),
    full: supplyWith(plant, filled(soil), rings),
    fullMore: supplyWith(plant, filled(soilMore), rings + 1),
    fullLess: supplyWith(plant, filled(soilLess), rings - 1),
  };
}

/**
 * @param {Outlook} outlook
 * @returns {Outlook} the one that says what could still grow on a piece that stands: in dry ground no plan holds, and a
 *   short want would cost one healthy piece per turn
 */
export const inFullGround = (outlook) =>
  ({ ...outlook, pressureToBuild: atBase(1), dried: outlook.full, driedMore: outlook.fullMore });
