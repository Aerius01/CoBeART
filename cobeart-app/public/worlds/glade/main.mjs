// Glade world wiring (BRIEF.md "Runtime"): frame messages, the fixed-step loop, rendering, the panel and keys.
// Simulation and rendering live in sim/ and render/; this file only connects them.
import { PARAMS, PRESETS, defaultParams, switchedParams, validateParams } from './params.mjs';
import { engineIntervalS } from './sim/plants.mjs';
import { resetState, resolveFoot, step } from './sim/step.mjs';
import { SPECIES } from './species/index.mjs';
import {
  WIND_MAX_DT_S, clearMeadowField, createMeadowField, packDueRecords, stepMeadowWind, syncMeadowField,
  writePlantTable,
} from './render/field.mjs';
import { loadSpeciesAssets } from './render/organ/species-look.mjs';
import { createRenderer } from './render/renderer.mjs';
import { createPanel } from './panel.mjs';

/** The bakes and textures of the organs, relative to this module. */
const ASSETS_PATH = 'assets/organs/';
/** Time between two readout updates, in ms. */
const READOUT_INTERVAL_MS = 250;
/** Shortest interval between two dropped-time warnings, in ms. */
const DROP_WARN_INTERVAL_MS = 5000;
/** @type {readonly import('./render/renderer.mjs').GroundView[]} what E cycles through */
const GROUND_VIEWS = Object.freeze(['none', 'water', 'light']);

/** @param {unknown} err */
function showError(err) {
  console.error(err);
  const box = /** @type {HTMLElement} */ (document.getElementById('error'));
  box.hidden = false;
  box.textContent = String(/** @type {Error} */ (err)?.stack ?? err);
}

/** @param {Readonly<import('./params.mjs').GladeParams>} params @returns the chosen species, built from its values */
const chosenSpecies = (params) => SPECIES[params.species].create(params[params.species]);

/** @param {EventTarget | null} target */
const isFormField = (target) => target instanceof Element && target.closest('input, select, textarea') !== null;

async function start() {
  const arena = window.__COBEART_CONFIG__?.arena;
  if (!arena) throw new Error('window.__COBEART_CONFIG__.arena is missing; open Glade through the hub (npm run web)');

  /** @type {Readonly<import('./params.mjs').GladeParams>} */
  let params = defaultParams();
  let species = chosenSpecies(params);
  let sim = resetState(params, arena);
  const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('view'));
  const assetsBase = new URL(ASSETS_PATH, import.meta.url);
  const assets = Object.fromEntries(await Promise.all(Object.keys(SPECIES).map(async (name) =>
    [name, await loadSpeciesAssets(assetsBase, SPECIES[name].create(params[name]))])));
  const renderer = createRenderer(canvas, arena, assets);
  const field = createMeadowField(renderer.maxTextureSize);
  new ResizeObserver(() => renderer.resize()).observe(canvas);
  console.info(`glade: seed ${params.seed}`);

  /** @type {import('./sim/step.mjs').Sighting} */
  let sighting = null;
  let view = GROUND_VIEWS[0];
  let wind = false;
  /** Seconds of wind time, which runs on while the wind is off. */
  let windTime = 0;
  let readoutMs = -Infinity;
  let readoutFrames = 0;
  let loggedCapacity = sim.state.capacity;
  let lastMs = /** @type {number | null} */ (null);
  let owedS = 0;
  let droppedMs = 0;
  let lastWarnMs = -Infinity;

  /**
   * Makes `nextParams` the live params; the species is rebuilt when the choice or the chosen species' values change,
   * and every living plant goes on with it.
   * @param {Readonly<import('./params.mjs').GladeParams>} nextParams
   */
  const commit = (nextParams) => {
    const isSame = nextParams.species === params.species && nextParams[nextParams.species] === params[params.species];
    if (!isSame) species = chosenSpecies(nextParams);
    params = nextParams;
  };

  /**
   * Commits `nextParams` with a fresh glade; owed time and the capacity baseline restart with it, and the grass field
   * is emptied (plant ids restart).
   * @param {Readonly<import('./params.mjs').GladeParams>} nextParams
   */
  const commitReset = (nextParams) => {
    // Built first, so a throw leaves everything as it was.
    const next = resetState(nextParams, arena);
    commit(nextParams);
    sim = next;
    clearMeadowField(field);
    owedS = 0;
    loggedCapacity = sim.state.capacity;
    console.info(`glade: reset, seed ${params.seed}`);
  };

  window.addEventListener('message', (e) => {
    if (e.data?.type !== 'frame') return;
    // A frame without the role means the foot is not tracked now (BRIEF.md "Fit with the system").
    const body = e.data.frame?.bodies?.[params.foot_role];
    sighting = body ? { x: body.x, y: body.y, z: body.z, receivedMs: performance.now() } : null;
  });

  /** @type {readonly import('./params.mjs').PresetName[]} the one ordered list behind keys 1, 2 and the dropdown */
  const presetNames = /** @type {import('./params.mjs').PresetName[]} */ (Object.keys(PRESETS));
  /** Name of the active preset (panel edits change the set, not the name); the start params are defaultParams(). */
  let presetName = /** @type {import('./params.mjs').PresetName} */ (presetNames.find((n) => PRESETS[n] === params));
  /** Each preset's set for this session; the active preset's entry is stale until a switch stores `params`. */
  const storedPresets = { ...PRESETS };
  console.info(`glade: preset ${presetName}`);

  const panel = createPanel({
    readout: /** @type {HTMLElement} */ (document.getElementById('readout')),
    arena,
    presetNames,
    initialPreset: presetName,
    onPreset: (name) => switchPreset(name),
    getParams: () => params,
    apply(next, key) {
      if (PARAMS.find((spec) => spec.key === key)?.kind === 'structural') {
        commitReset(next);
        return;
      }
      if (key === 'foot_role') sighting = null;
      commit(next);
    },
  });

  /**
   * Commits a preset as the live params without a reset: the active set is stored under its name, then the target's
   * stored set is loaded with the tracked body, seed and structural values kept (G46).
   * Throws when the set is invalid, leaving everything as it was.
   * @param {import('./params.mjs').PresetName} name
   */
  function switchPreset(name) {
    const next = switchedParams(name === presetName ? params : storedPresets[name], params);
    validateParams(next, arena);
    storedPresets[presetName] = params;
    commit(next);
    presetName = name;
    panel.reload(name);
    console.info(`glade: preset ${name}`);
  }

  /** @param {import('./params.mjs').PresetName} name key path: logs a rejected switch instead of throwing */
  const switchPresetByKey = (name) => {
    try {
      switchPreset(name);
    } catch (err) {
      console.error(`glade: preset ${name} rejected: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  /** @returns {string} JSON of both presets as they would be live: the active set as edited, the other as stored */
  const presetsJson = () => JSON.stringify(Object.fromEntries(presetNames.map((n) =>
    [n, n === presetName ? params : switchedParams(storedPresets[n], params)])), null, 2);

  /** @param {string} json */
  const copyToClipboard = (json) => {
    if (!navigator.clipboard) {
      console.error('glade: D could not copy to the clipboard: navigator.clipboard is unavailable on this page');
      return;
    }
    navigator.clipboard.writeText(json).catch((err) => {
      console.error(`glade: D could not copy to the clipboard (${err?.name ?? 'Error'}: ${err?.message ?? err}); ` +
        'copy the JSON from the line above');
    });
  };

  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || isFormField(e.target)) return;
    switch (e.key.toLowerCase()) {
      case 'e': view = GROUND_VIEWS[(GROUND_VIEWS.indexOf(view) + 1) % GROUND_VIEWS.length]; break;
      case 'w': wind = !wind; break;
      case 't': panel.show(!panel.visible()); break;
      case 'r': commitReset(params); break;
      case '1': case '2': {
        const name = presetNames[Number(e.key) - 1];
        if (name) switchPresetByKey(name);
        break;
      }
      case 'd': {
        const json = presetsJson();
        console.log(`glade: presets (active ${presetName})\n${json}`);
        copyToClipboard(json);
        break;
      }
      default: break;
    }
  });

  /** @param {import('./sim/field.mjs').Foot} foot */
  const stepOnce = (foot) => {
    step(sim.state, foot, params, species, sim.scratch);
    if (sim.state.capacity > loggedCapacity) {
      loggedCapacity = sim.state.capacity;
      console.info(`glade: plant capacity grew to ${loggedCapacity}`);
    }
  };

  /** @param {number} nowMs */
  const frame = (nowMs) => {
    try {
      const frameS = lastMs === null ? 0 : (nowMs - lastMs) / 1000;
      owedS += frameS;
      lastMs = nowMs;
      const foot = resolveFoot(sighting, nowMs, params);
      for (let n = 0; n < params.max_steps_per_frame && owedS >= params.dt; n++) {
        stepOnce(foot);
        owedS -= params.dt;
      }
      if (owedS >= params.dt) {
        // Owed time beyond the catch-up limit is dropped, so the glade resumes as if no time had passed.
        const whole = Math.floor(owedS / params.dt) * params.dt;
        owedS -= whole;
        droppedMs += whole * 1000;
      }
      if (droppedMs > 0 && nowMs - lastWarnMs >= DROP_WARN_INTERVAL_MS) {
        console.warn(`glade: dropped ${droppedMs.toFixed(0)} ms of simulation time (more than ` +
          `max_steps_per_frame = ${params.max_steps_per_frame} steps owed); find the stall if this repeats`);
        droppedMs = 0;
        lastWarnMs = nowMs;
      }
      const windStepS = Math.min(frameS, WIND_MAX_DT_S);
      windTime += windStepS;
      syncMeadowField(field, sim.state.plants, sim.state.count, params.size_jitter);
      stepMeadowWind(field, params, wind, windStepS);
      packDueRecords(field, sim.state, species, params.dt);
      writePlantTable(field, sim.state.plants, species, engineIntervalS(params.dt), params.plant_scale);
      renderer.render(sim.state, params, species, field, windTime, { view });

      readoutFrames++;
      if (nowMs - readoutMs >= READOUT_INTERVAL_MS) {
        if (Number.isFinite(readoutMs)) {
          const flowers = species.organs.flower === undefined ? null : field.flowerCount;
          panel.readout(sim.state.count, field.leafCount, flowers, (readoutFrames * 1000) / (nowMs - readoutMs),
            renderer.gpuMs());
        }
        readoutMs = nowMs;
        readoutFrames = 0;
      }
    } catch (err) {
      showError(err);
      return;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  window.__glade = {
    get params() { return params; },
    get state() { return sim.state; },
    get species() { return species; },
    get view() { return view; },
    get wind() { return wind; },
    get field() { return field; },
  };
}

start().catch(showError);
