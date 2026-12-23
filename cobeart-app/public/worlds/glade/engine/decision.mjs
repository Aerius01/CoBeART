// The one place that decides what a plant builds (GE29). A later roadmap replaces this weighted draw with an economy.

/**
 * A legal build at its place in the string.
 * @typedef {import('./species.mjs').Build & {place: number}} Offer
 */

/**
 * The offer to save up for: the pending one while its place still offers, else a weighted draw over all offers,
 * affordable or not. Null if no offer has a positive weight. `grow` in plant.mjs holds the rule that the choice is
 * saved for until it is affordable.
 * @param {Offer[]} offers
 * @param {number | null} pending place of the earlier choice
 * @param {() => number} draw next number in [0, 1); called only for a new draw
 * @returns {Offer | null}
 */
export function chooseBuild(offers, pending, draw) {
  const kept = offers.find((offer) => offer.place === pending);
  if (kept) return kept;
  const weighted = offers.filter((offer) => offer.weight > 0);
  if (weighted.length === 0) return null;
  let left = draw() * weighted.reduce((sum, offer) => sum + offer.weight, 0);
  for (const offer of weighted) {
    left -= offer.weight;
    if (left < 0) return offer;
  }
  return weighted[weighted.length - 1];
}
