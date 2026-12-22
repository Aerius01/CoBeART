# Glade grass roadmap (GG)

Load the `orchestrate` skill before any implementation work. The user names the phase to run.

**Roadmap ID:** `GG`. Scope: draw Glade's plants as the 3D grass built by the plants roadmap, driven by the existing energy simulation, so the user can judge the look and find by eye how many clumps look full. Decisions are numbered `GG1`, `GG2` and so on.

**Status (2026-12-22):** both phases done; the roadmap is complete. What is left is under "Deferred".

**Sources:**
- `BRIEF.md` in this folder is the source of truth for behaviour. When it and this file disagree, fix the brief first. It still describes sprites; Phase 1 updates it before its WPs start.
- Two completed roadmaps are archived locally (gitignored, so absent from worktrees; quote what a brief needs):
  - `implementation/glade/archive/GLADE_ROADMAP.md` (`GL`): the simulation, presets and panel.
  - `implementation/glade/archive/PLANTS_ROADMAP.md` (`GP`): the grass model, bake and renderer.
  - Both number decisions `G1` upwards. Cite them here as "GL G46" or "GP G70".

## Project facts

- **Worktree base:** `.claude/settings.local.json` sets `worktree.baseRef: "head"` (verified 2026-12-22).
- **Ports:** `3000 + 100 * phase + wp` (GG 1.3 uses 3103); 3000 is the orchestrator's. Start a hub with `PORT=<port> node server.js` from `cobeart-app/` (there is no `electron/server.js`) and stop it by PID.
- **Worktrees:** run `npm ci` in the worktree's `cobeart-app/` before tests or a hub. `dev/out/` is gitignored, so bakes and references there exist only in the main checkout.
- **Browser checks:** the Playwright MCP browser does not start on this machine (its browser is not installed). Use `playwright-core` from the npx cache with headless Chromium and `--use-angle=gl-egl --ignore-gpu-blocklist`, which renders on the Intel GPU. Software rendering (SwiftShader) fails `grass-check.html` at 3e-4 against its 1e-5 tolerance, on old and new code alike. Screenshots go under the repo's `.playwright-mcp/`. Frame time that counts is measured by the user in Brave.
- **Browser target:** Chromium only (GP G67).
- **Files no WP edits:** `ROADMAP.md`, `BRIEF.md`, `CLAUDE.md`.
- **Gate commands**, from the repo root unless noted, each capped with `timeout`:
  - `cd cobeart-app && npm test` (182 pass after Phase 1, about 10 s)
  - `node scripts/fitness.mjs` and `node --test scripts/fitness.test.mjs` (0 violations, 16 pass)
  - `~/miniconda3/envs/lpy/bin/python -m pytest` on `dev/lpy/tests`, `dev/plant/tests` and `dev/vat/tests`, when a phase touches the shader, the VAT loader or the paths they use
  - `~/miniconda3/envs/splat-env/bin/python -m flake8` on `dev/lpy`, `dev/vat` and `dev/plant`, when Python changes
  - `dev/grass-check.html` in a browser, when the shader or VAT packing changes: all cases pass against a fresh bake and reference. The files in `dev/out/` predate the hash check (GP G76), so regenerate them first.

### Constraints every agent follows

- **Fitness rules:** nothing under `public/worlds/`, including `.md`, may contain a socket client call, the socket library name or a hub namespace path. No literal `3000` in non-test `.js` or `.html` under `public/`.
- **Modules:** browser code is ES modules without a bundler. `sim/` and `params.mjs` never touch the DOM, `window` or WebGL. Tests are CommonJS files in `cobeart-app/test/` that `import()` the modules.
- **Runtime code never imports from `dev/`;** `dev/` pages may import runtime code.
- **Code style:** JSDoc types on every export and typed-array field, no per-frame logging, errors that name the value and the fix, no old code kept for compatibility.

## Decisions (grill of 2026-12-22)

- **GG1 Grass replaces the sprites.** The sprite renderer, atlas and their parameters are removed, with no toggle.
- **GG2 Spacing is a seeding rule only.** `min_spacing_mm` is the least distance at which a new seed can take root. It never changes the energy field or a clump's energy need. Sparse clumps leave energy that floods outward and widens the plantable area; that is part of the emergent design. (An alternative that scaled a clump's need with its floor area was rejected.)
- **GG3 No plant cap.** The user finds the count with the spacing slider, helped by a live plant count and frame time. Very tight spacing may slow the page.
- **GG4 Speed comes from the energy system.** There are no growth or death timers. `r` is the most a clump can take per second, and `decline_rate` its loss per second when its needs go entirely unmet. Existing values stay as the start; the user tunes them live.
- **GG5 Size follows the peak.** A clump's growth is the highest energy it has reached (`peak`), so it never shrinks back.
- **GG6 Health is energy over peak.** Vitality `v = energy / peak`. A starving clump wilts in place; fed again it greens up first and then grows on. No extra rule is needed: feeding raises `energy`, which raises `v` to 1 and then `peak`.
- **GG7 Point of no return.** At `v <= V_DEAD` (0.15 in the bake) every leaf is dead. The clump then takes nothing from the ground and loses `decline_rate` per second until it is removed at 0. No flag is stored: `energy` can only fall from there, so the condition holds by itself.
- **GG8 One clump shape,** varied by rotation, size and growth. More shapes only if the user sees repetition.
- **GG9 Existing wind, with an on/off switch.** Its gust tuning is unfinished and stays out of this roadmap.
- **GG10 Desktop first.** Tune for the user's desktop and the current top-down view on black. Projection onto the floor is tuned on site later.
- **GG11 Both presets stay,** and both are judged, each with a still and a moving foot.
- **GG12 Three wind sliders and a readout** (Phase 1 grill). `wind_speed_mps` 2, `wind_direction_deg` 30 and `gust_mps` 4 are parameters; the other wind values keep the demo page's settings as constants in one module. The readout (plant count, frames per second, GPU ms) shows and hides with `T`.
- **GG13 Wind is shared by the presets** (Phase 1 grill). A preset switch keeps the live wind values, as it keeps `foot_role` and `seed`.
- **GG14 Wind is off at start** (Phase 1 grill), so growth is first judged without motion; `W` turns it on.
- **GG15 Spacing starts at 100 mm** in both presets, range 0 to 400 mm (Phase 1 grill). The start is superseded by GG16.
- **GG16 Starting values tuned by eye** (user, with the mouse, 2026-12-22), because plants burst to full size in 0.5 s. Walking: `r` 0.5, `r_maintain` 1.5, `lambda_max` 400. Standing: `r` 0.25, `r_maintain` 0.15, `lambda_max` 150. Both: `min_spacing_mm` 75, a working value: the user will revisit spacing once the other plant models are in, so it needs no fine tuning before then.
- **GG17 Wilting takes about 2 s** (Phase 2 grill): `decline_rate` 0.5 in both presets, so the drying and drooping can be followed by eye.
- **GG18 Standing fills the floor** (Phase 2 grill); it is not kept to a patch.
- **GG19 One clump shape stays** until other species or shapes are made (Phase 2 grill).
- **GG20 Growth bands wait** (Phase 2 grill). Take up skipping hidden leaves (GP G70) when the show machine or a second species drops below 60 fps.

## Measured before Phase 1

The existing simulation at `h` 50, run headless on a scratch copy whose spacing check reaches beyond the adjacent cells (WP 1.2 builds this). Seed 1, foot at z = 0, still at the centre or walking a 1.5 m circle at 800 mm/s, lifted after 60 s. Without GG7, so small differences are expected.

| Preset | Foot | Spacing (mm) | Plants at 5 s | at 30 s | at 60 s | Floor empty after the lift |
|---|---|---|---|---|---|---|
| walking | still | 15 (sprites) | 434 | 401 | 397 | 0.7 s |
| walking | still | 100 | 199 | 397 | 397 | 7.0 s |
| walking | still | 150 | 112 | 369 | 392 | 15.0 s |
| walking | moving | 15 (sprites) | 410 | 370 | 421 | 2.5 s |
| walking | moving | 100 | 281 | 396 | 413 | 6.3 s |
| walking | moving | 150 | 167 | 390 | 382 | 12.6 s |
| standing | still | 15 (sprites) | 3,156 | 25,426 | 35,581 | 16.6 s |
| standing | still | 100 | 452 | 2,135 | 2,419 | not within 40 s |
| standing | still | 150 | 232 | 1,015 | 1,119 | not within 40 s |
| standing | moving | 100 | 612 | 2,336 | 2,426 | not within 40 s |

What this says:
- **Walking** settles near 400 clumps at any spacing, because the count tends to `input_power / r_maintain` = 800 / 2. Spacing changes how far they spread: with a still foot the 90% radius at 60 s goes from 228 mm (sprites) to 1,306 mm at 100 mm spacing. The trail also lingers longer after the lift.
- **Standing** fills the whole floor at 100 mm spacing within about a minute and stays, because ground energy far exceeds what about 2,400 clumps use.
- The levers are `input_power`, `r_maintain` and `ground_half_life_s`. Changing the starting values is the user's call in Phase 2 (GG2, GG4).
- **Render budget:** the canonical bake took 6.4 to 6.9 ms GPU at 2,000 fully grown clumps in Brave at 2560 x 1315 (GP G69), linear in the count, so a full floor at 100 mm spacing is about 8 ms.

## Phase 1: Grass in the world (3 WPs in 2 waves)

At the end of this phase Glade draws 3D grass from the live simulation, and the user can play with it using the mouse in both presets.

**Before the WPs (orchestrator):** update `BRIEF.md` to GG1 to GG11 (sections 3 and 4, Rendering, Runtime, the parameter table and the layout) and commit it as the WP base.

**Between the waves** the phase branch passes its tests but the world page is broken: WP 1.2 removes fields the sprite renderer reads, and WP 1.3 replaces that renderer. This is accepted within the phase branch only.

### 1.1 Move the grass runtime out of `dev/` (Sonnet, wave 1)

- **Owns:**
  - `glade/dev/grass/`, `glade/dev/vat/`, `glade/dev/wind/`, `glade/dev/plant/`, `glade/dev/grass-demo.html`, `glade/dev/grass-check.html`, `glade/dev/wind-demo.html`
  - new `glade/render/grass/`, `glade/render/view.mjs`, `glade/assets/`
  - `cobeart-app/test/glade-grass-instances.test.js`, `glade-grass-vat.test.js`, `glade-vat.test.js`
- **Scope:**
  - `git mv` into `glade/render/grass/`: `dev/grass/renderer.mjs`, `dev/grass/shader.mjs`, `dev/grass/vat-textures.mjs`, `dev/vat/vat.mjs`, `dev/wind/wind.mjs`. `dev/grass/instances.mjs` is demo-only and stays; `createPlants` (random scatter, demo-only) moves out of `wind.mjs` into it.
  - Move `maxModelZ` from `grass-demo.html` to `render/grass/vat-textures.mjs` as an export with a test; the world needs it for the depth range.
  - Move `topDownMatrix` and `obliqueMatrix` from `dev/wind/renderer.mjs` to `render/view.mjs`.
  - Update every import and path, including `dev/plant/tests/test_shader_mirror.py`, `dev/vat/tests/decode_vat.mjs` and mentions in `dev/**/*.md`.
  - Commit the canonical bake as `glade/assets/grass.vat.glb`, freshly made with the commands in `grass-demo.html` (`--samples 49`, `--blade-segments 6 --cross-segments 2 --sheath-rows 1`). The demo page defaults to it.
  - Renderer items of GP G77: instance slot 8 carries model time `t` instead of `g`, `u_tEnd` goes, and the capture program compiles on the first `capture` call. Update the demo page and the slot documentation. The per-context program cache is dropped: the world creates one renderer.
- **Must pass:**
  - The `dev/` Python tests (lpy interpreter), `npm test`, fitness and flake8.
  - `git grep -nE "from '(\.\./)*dev/" -- cobeart-app/public/worlds/glade ':!cobeart-app/public/worlds/glade/dev'` finds nothing.
  - `grass-check.html` passes every case for the new bake and its fresh reference.
  - `grass-demo.html` and `wind-demo.html` load with a clean console; a screenshot of each is in the report.

### 1.2 Peak, wilting and wide spacing in the simulation (Sonnet, wave 1)

- **Owns:** `glade/params.mjs`, `glade/sim/state.mjs`, `glade/sim/plants.mjs`, `glade/sim/step.mjs`, and the tests `glade-params`, `glade-state`, `glade-plants`, `glade-step`. New `glade-scenarios.test.js` for the long runs, so `npm test` runs them in parallel with the other files.
- **Scope:**
  - **Pool:** add `peak: Float32Array`, the highest `energy` reached, starting at the seed energy. Remove `mature` (it equals `peak >= PLANT_MAX`), `frame` and `direction`, plus `DIRECTION` and `updateFrames`. The young and mature rules (GL G37) are unchanged, read from `peak`.
  - **Death (GG7):** export `V_DEAD = 0.15` from `params.mjs`. In `feed`, a plant with `energy <= V_DEAD * peak` skips both draws and loses `decline_rate * dt`; the loss counts as consumed. It still blocks seeds until removed.
  - **Spacing:** `tooClose` searches `max(1, ceil(min_spacing_mm / h))` cells each way. Remove the `min_spacing_mm <= h` rule from `validateParams`.
  - **Parameters:** remove `N_frames`, `delta`, `sprite_size_mm`, `brightness_jitter` and the four `shadow_*`. Add `plant_scale` (1 is real size, live, 0.1 to 5) `wind_speed_mps` (2, 0 to 20), `wind_direction_deg` (30, 0 to 360) and `gust_mps` (4, 0 to 30), all live. `switchedParams` also carries the three wind values (GG13). Keep `size_jitter`. `min_spacing_mm` starts at 100, range 0 to 400 (GG15). `h` is then the only structural parameter.
- **Must pass:** `npm test`, with new tests for:
  - `peak` never falls, survives compaction and pool growth, and equals `energy` while a plant is only growing.
  - A starved plant fed again above `V_DEAD` recovers to `v = 1` and then grows. One fed again at or below it takes nothing from the ground and is removed.
  - Energy is conserved, counting consumed and decayed energy, in a run with dead plants.
  - Dead plants placed between living ones in the pool change nothing for the living: their energies and peaks, and the ground, match a run without the dead ones, including on the step where the dead are removed (this catches scratch values misaligned by compaction).
  - A wilted mature plant whose upkeep is met but whose growth is not holds its energy, and one just above `V_DEAD` still draws while one just below does not.
  - Two runs with the same seed and foot path give identical states over 30 s in both presets.
  - No two plants are closer than `min_spacing_mm` at 100 and 175 mm with `h` 50, over at least three seeds, checked by brute force.
  - `min_spacing_mm` does not affect `deposit`, `diffuse`, `spill` or `decay`: with spawning disabled, two spacings give identical grids.
  - Walking with a still foot at 100 mm spacing holds 340 to 460 plants at 30 s, and standing 1,900 to 2,400 (see the table above).

### 1.3 Draw the grass in the world (Sonnet, wave 2)

- **Owns:**
  - `glade/main.mjs`, `glade/panel.mjs`, `glade/index.html`, `glade/render/renderer.mjs`, `glade/render/shaders.mjs`, new `glade/render/grass/field.mjs`
  - deletions: `glade/render/atlas.mjs`, `glade/dev/atlas-preview.html`, `glade/dev/render-demo.html`, `cobeart-app/test/glade-atlas.test.js`
  - new `cobeart-app/test/glade-grass-field.test.js`
- **Uses:** WP 1.1's `createGrassRenderer`, `stagePair`, `loadVat`, `topDownMatrix`, `stepPlants` and bake; WP 1.2's pool and parameters.
- **Scope:**
  - **`field.mjs` (pure):** the wind state and instance values of the live plants.
    - Rotation, size and sway frequency come from the plant's `seed`, so they never change during its life.
    - Lean and lean velocity must follow the plant, not the slot, because the pool compacts when plants die. Both lists are in ascending `id`, so match them with one merge pass. New plants start at rest.
    - Growth slots: `t = peak * t_end`, `v = energy / peak`, and the stage pair of `t`.
    - A reset restarts ids at 0, so it needs a fresh field.
  - **`renderer.mjs`:** keep context creation (with antialiasing on and a depth buffer), resize, the heatmap and context-loss handling. Draw the heatmap first, then the grass with `topDownMatrix` at zoom 1, on black. Remove the sprite program and atlas.
  - **Checks at start:** the bake's `V_DEAD` equals the one in `params.mjs`, or an error names both. A missing bake shows the visible error box.
  - **`main.mjs`:** load the bake before the loop starts, step the wind with the frame time (capped), and add `W` for wind on and off, off at start (GG14). Wind off means zero wind, so clumps settle upright.
  - **Readout** (GG12): plant count, frames per second and GPU ms, shown and hidden with the panel.
- **Must pass:**
  - `npm test` and fitness. New field tests: a plant keeps its rotation, size and lean when an older plant is removed; a new plant starts at rest; a reset field carries nothing over; `v` and `t` are right for a growing, a wilting and a dead plant.
  - `git grep -nE "atlas|N_frames|sprite|shadow_|DIRECTION" -- cobeart-app/public/worlds/glade ':!*.md'` finds nothing.
  - In a browser through the hub, with the mouse source and a clean console, in both presets, still and moving: grass grows under the held button, wilts after release and disappears. `E`, `T`, `D`, `R`, `W`, `1` and `2` work. A structural edit of `h` resets cleanly. Screenshots of growth, full growth and wilting are in the report.
  - A plant at a known arena position appears at the same screen position as its heatmap cell (D18).

**Phase gate:** every Must-pass on the merged head and all gate commands. The orchestrator updates the Glade paragraph of `CLAUDE.md`. Then the user plays with it before anything is merged:
- `cd cobeart-app && PORT=3400 npm run web`, then `http://127.0.0.1:3400/host/?world=glade&source=mouse` in Brave.
- Both presets (`1`, `2`), each with a still and a moving mouse, at spacings of about 60, 100 and 150 mm.
- Expect standing to flood the floor at the starting values (see "Measured before Phase 1").

## Phase 2: Tune it to look full

**Carry-over from Phase 1:**
- The mouse sends z = 100 mm, so its power is 70% of a foot at z = 0 (`(1 - z²/R²)³`). Plants held under the mouse before GG16, seed 1, button released after 30 s:

  | Preset | Foot | Spacing (mm) | 5 s | 15 s | 30 s | Empty after release |
  |---|---|---|---|---|---|---|
  | walking | still | 60 / 100 / 150 | 260 / 154 / 96 | 281 / 268 / 217 | 280 / 280 / 270 | 2.7 / 6.3 / 14.3 s |
  | walking | moving | 60 / 100 / 150 | 294 / 228 / 132 | 280 / 265 / 247 | 267 / 278 / 272 | 3.4 / 5.8 / 10.7 s |
  | standing | still | 60 / 100 / 150 | 808 / 371 / 188 | 2,526 / 1,103 / 551 | 4,459 / 1,889 / 926 | 43 / 63 / over 70 s |
  | standing | moving | 60 / 100 / 150 | 1,103 / 530 / 273 | 3,853 / 1,653 / 822 | 5,417 / 2,185 / 1,055 | 41 / 61 / over 70 s |
- The same at the GG16 values (75 mm):

  | Preset | Foot | 5 s | 15 s | 30 s | Empty after release |
  |---|---|---|---|---|---|
  | walking | still | 254 | 367 | 370 | 5.0 s |
  | walking | moving | 336 | 343 | 347 | 4.6 s |
  | standing | still | 565 | 1,689 | 2,814 | 32 s |
  | standing | moving | 772 | 2,579 | 3,441 | 30 s |

  A moving walking foot leaves plants at about 75% of full size on average, because the ground behind it runs dry before they finish.
- GPU time on this machine's Intel GPU in headless Chromium, for orientation only: about 10 ms at 2,400 plants (1920 x 1080), measured before GG16. At the GG16 values the standing preset with a moving mouse does not hold 60 fps there: 10.5 ms at 1,983 plants, 19.6 ms at 2,885, 23.3 ms and 13 fps at 3,428, 33 ms with wind at 3,498, with simulation time dropped. Walking stays at 4.4 ms (284 plants). **Brave is the reference and does hold it:** the user ran about 3,500 plants in standing at about 60 fps (2026-12-22) and accepts the frame rate. CPU: the simulation step takes about 4 ms per frame there, half of it in `spill`, which rescans the whole grid every substep; start there if CPU time ever matters.
- Structure ideas to take up only if `main.mjs` grows: move the preset session (`storedPresets`, `switchPreset`, `presetsJson`) into its own module; rename the `field` variable in `main.mjs` to `grass`.

At the end of this phase both presets have starting values the user chose by eye, and the frame rate holds at them.

**Settled at the phase grill:** GG17 to GG20. The only change was `decline_rate`.

## Deferred (not in this roadmap)

- **Wind:** gust tuning, then hand-driven wind from OptiTrack.
- **On site, long runs:** the shader's wind clock is a 32-bit float that never wraps, so leaf flutter gets coarser with page time (about 0.8 degrees of error after 8 h, 4 after 24 h, calculated). A daily reload clears it; the full fix is to quantise the leaf phase so the clock can wrap.
- **On site:** size and spacing at projector scale, `foot_role`, `R` and `input_power` against the marker mount, and the site machine's GPU.
- **Spacing:** revisit 75 mm once the other plant models exist (GG16).
- **Growth bands** (GG20): should draw about 36% of the leaves.
- **More clump shapes** (GG19): two or three more seeds of the bake, one draw each.
- **Forb (second species):** GP G71 to G75, G78 and G79.
- **From the GL roadmap:** both feet, audio, an ellipsoid foot field, automatic switching between the presets, per-plant brightness variation (dropped with the sprites; it needs a free instance slot).

## Outcomes

One subsection per phase: commit ids, test results, decisions, lessons, and the next phase's base commit.

### Phase 1: Grass in the world (2026-12-22)

- **Commits** on `gg-1-grass-in-world` from `6b18318`: WPs `d81fd8c` (1.1), `cbfec5c` (1.2), `7d841c2` (1.3); review fixes `c6121d8`, `93fbd27`, `181e910`, `a1fc840`, `d0c1aa5`, `bf3a807`. All on Sonnet.
- **Gate:** `npm test` 182, fitness 0 violations and 16 pass, Python 103 + 77 + 57, flake8 clean, `grass-check.html` 10/10 on the Intel GPU, host page walkthrough with the mouse in both presets.
- **Decisions:** GG12 to GG15 (phase grill), GG16 (user's tuning at the hand-over).
- **Counts with GG7 in place** (z = 0, 100 mm) match "Measured before Phase 1" within 8%: walking still 399 at 30 s, standing still 2,135 at 30 s and 2,419 at 60 s.
- **Review:** correctness round 1 found one defect (gusts jumped on a wind direction change) and leaf tips clipped at the floor; round 2 none; structure removed duplicated instance layout, wind values and GL helpers; optimization made compaction 8 to 10 times and the wind step 2 to 9 times faster; the final round found none.
- **Fixer models:** my choice was Sonnet for all five fixes, because triage had pinned the change; `jev_fix_model.py` said Opus for the four it could score (reach 0.93 to 0.98, substance about 0). All five landed without rework.
- **Lessons:** an agent's worktree starts from the HEAD of the folder the orchestrator's shell is in, not from the main checkout; Step 0 caught one wrong base. Pixel comparisons need the GPU, since software rendering differs between two runs of the same code.

### Phase 2: Tune it to look full (2026-12-22)

- **Decisions:** GG16 (tuned at the Phase 1 hand-over) and GG17 to GG20 (phase grill). `decline_rate` was the only change, made without agents or staged reviews.
- **Gate:** `npm test` 182, fitness 0 violations, both presets grown with the mouse in a browser with a clean console.
- **Final values**, mouse at z = 100 mm, seed 1, released after 30 s:

  | Preset | Foot | 5 s | 15 s | 30 s | Empty after release |
  |---|---|---|---|---|---|
  | walking | still | 249 | 382 | 379 | 6.4 s |
  | walking | moving | 396 | 508 | 504 | 5.9 s |
  | standing | still | 565 | 1,689 | 2,814 | 33.5 s |
  | standing | moving | 772 | 2,597 | 3,437 | 31.4 s |
