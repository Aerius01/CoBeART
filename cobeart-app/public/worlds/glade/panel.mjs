// Glade tuning panel: lil-gui built from the PARAMS metadata (BRIEF.md "Runtime", GL grill G33).
// The controls are bound to a candidate copy, since lil-gui writes into its object on every drag tick; a value
// reaches the live params only after validateParams accepts it. Live keys commit on change while valid and snap
// back on finish when invalid; structural keys (they reset the glade) commit on finish only.
// Each species' values sit in a folder of its name, one closed subfolder per group. The readout (plants, leaves,
// flowers, frame rate, GPU time) shows and hides with the panel.
import GUI from './vendor/lil-gui.esm.min.js';
import { PARAMS, validateParams } from './params.mjs';
import { SPECIES } from './species/index.mjs';

/** Number ranges wider than this get a plain number box instead of a slider (e.g. `seed`). */
const MAX_SLIDER_SPAN = 1e6;

/**
 * @typedef {object} PanelDeps
 * @property {HTMLElement} readout element the readout text goes into
 * @property {() => Readonly<import('./params.mjs').GladeParams>} getParams the committed params
 * @property {(next: Readonly<import('./params.mjs').GladeParams>, key: string) => void} apply commits `next`
 *   (already validated); throws to reject it, e.g. when a structural rebuild fails
 * @property {import('./params.mjs').Arena} arena
 * @property {readonly import('./params.mjs').PresetName[]} presetNames options of the preset dropdown, in key order
 * @property {import('./params.mjs').PresetName} initialPreset the preset active at start
 * @property {(name: import('./params.mjs').PresetName) => void} onPreset switches to the named preset; throws to reject it
 */

/**
 * @typedef {object} Panel
 * @property {(visible: boolean) => void} show
 * @property {() => boolean} visible
 * @property {(plants: number, leaves: number, flowers: number | null, fps: number, gpuMs: number | null) => void
 *   } readout writes the readout; null `flowers` (a species without) and a null `gpuMs` (no timer extension, or nothing
 *   measured yet) leave their part out
 * @property {(presetName: import('./params.mjs').PresetName) => void} reload re-reads every control from the committed params and shows the
 *   preset name, discarding unapplied candidate values and any shown error
 */

/**
 * Builds the hidden panel; `T` in main.mjs shows it.
 * @param {PanelDeps} deps
 * @returns {Panel}
 */
export function createPanel({ readout, getParams, apply, arena, presetNames, initialPreset, onPreset }) {
  const gui = new GUI({ title: 'Glade' });
  const errorBox = document.createElement('div');
  errorBox.style.cssText = 'color:#f88;padding:4px 8px;white-space:pre-wrap;font:11px monospace;';
  errorBox.hidden = true;
  gui.domElement.insertBefore(errorBox, gui.domElement.children[1] ?? null);

  // Controls write into these copies on every drag tick; the committed params are frozen.
  /** @type {Record<string, unknown>} */
  const candidate = { ...getParams() };
  const speciesNames = /** @type {import('./species/index.mjs').SpeciesName[]} */ (Object.keys(SPECIES));
  const speciesCandidates = /** @type {Record<import('./species/index.mjs').SpeciesName, Record<string, number>>} */ (
    Object.fromEntries(speciesNames.map((name) => [name, { ...getParams()[name] }])));

  /** @param {unknown} err */
  const showError = (err) => {
    errorBox.textContent = err instanceof Error ? err.message : String(err);
    errorBox.hidden = false;
  };
  const clearError = () => { errorBox.hidden = true; };

  /**
   * @typedef {object} Field
   * @property {string} key as `apply` receives it
   * @property {() => unknown} committed the live value
   * @property {() => unknown} wanted the control's value
   * @property {() => object} next the committed params with the control's value
   * @property {() => void} restore puts the live value back into the control's object
   */

  /** @param {string} key a PARAMS key @returns {Field} */
  const paramField = (key) => ({
    key,
    committed: () => getParams()[key],
    wanted: () => candidate[key],
    next: () => ({ ...getParams(), [key]: candidate[key] }),
    restore: () => { candidate[key] = getParams()[key]; },
  });

  /**
   * @param {import('./species/index.mjs').SpeciesName} name
   * @param {string} key a key of the species' values
   * @returns {Field}
   */
  const speciesField = (name, key) => ({
    key: `${name}.${key}`,
    committed: () => getParams()[name][key],
    wanted: () => speciesCandidates[name][key],
    next: () => ({
      ...getParams(), [name]: Object.freeze({ ...getParams()[name], [key]: speciesCandidates[name][key] }),
    }),
    restore: () => { speciesCandidates[name][key] = getParams()[name][key]; },
  });

  /**
   * Validates and commits the params with the field's new value; null on success.
   * @param {Field} field
   * @returns {unknown} the error, or null
   */
  const tryCommit = (field) => {
    try {
      const next = Object.freeze(field.next());
      validateParams(next, arena);
      apply(next, field.key);
      clearError();
      return null;
    } catch (err) {
      return err;
    }
  };

  /**
   * @param {Field} field
   * @param {{ updateDisplay(): unknown }} controller lil-gui controller
   * @param {unknown} err
   */
  const reject = (field, controller, err) => {
    console.error(`glade panel: rejected ${field.key}: ${err instanceof Error ? err.message : String(err)}`);
    showError(err);
    field.restore();
    controller.updateDisplay();
  };

  /**
   * @param {any} controller lil-gui controller
   * @param {Field} field
   * @param {boolean} live whether valid values apply while dragging or typing
   */
  const connect = (controller, field, live) => {
    // Invalid values wait for the finish to be rejected.
    if (live) controller.onChange(() => { tryCommit(field); });
    controller.onFinishChange(() => {
      if (field.wanted() === field.committed()) {
        clearError();
        return;
      }
      const err = tryCommit(field);
      if (err !== null) reject(field, controller, err);
    });
  };

  // Not a PARAMS entry: the dropdown is bound to its own object, so it never reaches the candidate.
  const presetState = { preset: initialPreset };
  const presetController = gui.add(presetState, 'preset', [...presetNames]).name('preset');
  presetController.domElement.title = 'Switches the whole parameter set without resetting the glade; each preset keeps its edits until reload';
  let committedPreset = initialPreset;
  presetController.onChange(() => {
    const picked = presetState.preset;
    try {
      const name = presetNames.find((n) => n === picked);
      if (!name) throw new Error(`unknown preset "${picked}"; use one of ${presetNames.join(', ')}`);
      onPreset(name);
      committedPreset = name;
    } catch (err) {
      console.error(`glade panel: rejected preset ${picked}: ${err instanceof Error ? err.message : String(err)}`);
      showError(err);
      presetState.preset = committedPreset;
      presetController.updateDisplay();
    }
  });

  for (const spec of PARAMS) {
    const structural = spec.kind === 'structural';
    let controller;
    if (spec.type === 'enum') {
      controller = gui.add(candidate, spec.key, /** @type {string[]} */ ([...(spec.options ?? [])]));
    } else if (/** @type {number} */ (spec.max) - /** @type {number} */ (spec.min) > MAX_SLIDER_SPAN) {
      controller = gui.add(candidate, spec.key).step(/** @type {number} */ (spec.step));
    } else {
      controller = gui.add(candidate, spec.key, spec.min, spec.max, spec.step);
    }
    const unit = spec.unit ? ` (${spec.unit})` : '';
    controller.name(structural ? `${spec.key} ⟳` : spec.key);
    controller.domElement.title = `${spec.description}${unit}${structural ? '; resets the glade' : ''}`;
    connect(controller, paramField(spec.key), !structural);
  }

  for (const name of speciesNames) {
    const speciesFolder = gui.addFolder(name);
    for (const [group, specs] of Object.entries(Object.groupBy(SPECIES[name].values, (spec) => spec.group))) {
      const folder = speciesFolder.addFolder(group).close();
      for (const spec of specs) {
        const controller = folder.add(speciesCandidates[name], spec.key, spec.min, spec.max, spec.step);
        controller.domElement.title = `${spec.description}${spec.unit ? ` (${spec.unit})` : ''}`;
        connect(controller, speciesField(name, spec.key), true);
      }
    }
  }

  let shown = false;
  gui.hide();
  readout.hidden = true;
  return {
    show(visible) {
      shown = visible;
      gui.show(visible);
      readout.hidden = !visible;
    },
    visible() { return shown; },
    readout(plants, leaves, flowers, fps, gpuMs) {
      const blooms = flowers === null ? '' : ` · ${flowers} flowers`;
      const gpu = gpuMs === null ? '' : ` · ${gpuMs.toFixed(1)} ms GPU`;
      readout.textContent = `${plants} plants · ${leaves} leaves${blooms} · ${fps.toFixed(0)} fps${gpu}`;
    },
    reload(presetName) {
      Object.assign(candidate, getParams());
      for (const name of speciesNames) Object.assign(speciesCandidates[name], getParams()[name]);
      committedPreset = presetName;
      presetState.preset = presetName;
      for (const controller of gui.controllersRecursive()) controller.updateDisplay();
      clearError();
    },
  };
}
