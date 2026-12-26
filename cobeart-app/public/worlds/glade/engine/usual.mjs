// The usual prices of a plant with the need to reproduce (GF34): those of its decisions, smoothed over
// `reproduction.memory_s`, by which it judges what to keep and whom to serve first, so that a short drought does not
// strip it. Pure module apart from the plant it changes.

/** @typedef {import('./species.mjs').Species} Species */
/** @typedef {import('./plant.mjs').Plant} Plant */

/** Moves `usual` by `share` of the way towards `now`. */
function approach(usual, now, share) {
  usual.value += share * (now.value - usual.value);
  usual.interest += share * (now.interest - usual.interest);
}

/**
 * Brings the plant's usual prices forward by a turn of `dt` towards `plant.prices`: those of this turn's decision or,
 * in a resting turn, of the last one, which the prices of the turn itself stay close to, or the plant would not rest.
 * They start at the prices of the first decision and, until the plant is `memory_s` old, are the mean over its age.
 * @param {Plant} plant its clocks already moved on by `dt`; its `usual` is changed in place, made at the first call
 * @param {Species} species with `reproduction`
 * @param {number} dt s
 */
export function updateUsual(plant, { reproduction: { memory_s: memory } }, dt) {
  const { prices: { water, energy }, usual, time } = plant;
  if (usual === null) {
    plant.usual = { water: { ...water }, energy: { ...energy } };
    return;
  }
  const share = -Math.expm1(-dt / Math.min(memory, time));
  approach(usual.water, water, share);
  approach(usual.energy, energy, share);
}
