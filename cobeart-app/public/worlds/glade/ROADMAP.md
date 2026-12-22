# Glade growth engine roadmap (GE)

Load the `orchestrate` skill before any implementation work. The user names the phase to run.

**Roadmap ID:** `GE`. Scope: replace Glade's shared grass recording with plants that grow live, organ by organ, from rules that belong to their species. Ends when engine-grown grass replaces today's grass. Decisions are numbered `GE1`, `GE2` and so on.

**Status (2026-12-22):** written from a grill; no phase started. Next: Phase 1. Base: `main` at the commit that adds this file.

**Sources:**
- `BRIEF.md` in this folder is the source of truth for behaviour. It still describes the GG grass; Phase 3 updates it before its WPs start.
- Completed roadmaps are archived locally in `implementation/glade/archive/` (gitignored, so absent from worktrees; quote what a brief needs): `GLADE_ROADMAP.md` (`GL`, simulation), `PLANTS_ROADMAP.md` (`GP`, grass model, bake and renderer), `GRASS_ROADMAP.md` (`GG`, grass in the world). `GL` and `GP` both number decisions `G1` upwards: cite them as "GL G46" or "GP G70".
- Organ-level drawing was first considered in `implementation/glade/topology_review/ALTERNATIVES.md`, option (c).

## The idea

A plant is an economy, an organ is a project it can build, and a species limits what its plants can build. The growth rules offer the legal places, a decision rule picks what to build, and the plant's string of symbols records the result. Each organ symbol draws one prefabbed organ at its anchor. A reduced form of the economy in `/home/david-james/Desktop/24-economy-simulator` (C#, local) replaces the decision rule in a later roadmap: its ideas are borrowed, not its code.

## Project facts

- **Worktree base:** `.claude/settings.local.json` sets `worktree.baseRef: "head"`. An agent's worktree starts from the HEAD of the folder the orchestrator's shell is in.
- **Ports:** `3000 + 100 * phase + wp`; 3000 is the orchestrator's. Start a hub with `PORT=<port> node server.js` from `cobeart-app/` and stop it by PID.
- **Worktrees:** run `npm ci` in the worktree's `cobeart-app/` before tests or a hub. `dev/out/` is gitignored.
- **Browser checks:** the Playwright MCP browser is not installed here. Use `playwright-core` from the npx cache with headless Chromium and `--use-angle=gl-egl --ignore-gpu-blocklist` (Intel GPU). Software rendering fails `grass-check.html`. Screenshots go under the repo's `.playwright-mcp/`. The frame time that counts is measured by the user in Brave.
- **Browser target:** Chromium only (GP G67).
- **Files no WP edits:** `ROADMAP.md`, `BRIEF.md`, `CLAUDE.md`.
- **Gate commands**, from the repo root unless noted, each capped with `timeout`:
  - `cd cobeart-app && npm test`
  - `node scripts/fitness.mjs` and `node --test scripts/fitness.test.mjs`
  - `~/miniconda3/envs/lpy/bin/python -m pytest` on `dev/lpy/tests`, `dev/plant/tests` and `dev/vat/tests` when Python tools change
  - `~/miniconda3/envs/splat-env/bin/python -m flake8` on `dev/lpy`, `dev/vat` and `dev/plant` when Python changes

### Constraints every agent follows

- **Fitness rules:** nothing under `public/worlds/`, including `.md`, may contain a socket client call, the socket library name or a hub namespace path. No literal `3000` in non-test `.js` or `.html` under `public/`.
- **Modules:** ES modules without a bundler. The engine, `sim/` and `params.mjs` never touch the DOM, `window` or WebGL. Tests are CommonJS files in `cobeart-app/test/` that `import()` the modules. Runtime code never imports from `dev/`.
- **Engine boundary (GE3):** the engine takes and returns plain numbers and typed arrays, so it can later move to a worker or to Rust without changes to the renderer.
- **Randomness:** seeded per plant; the same seed and foot path give the same plants.
- **Emergence:** no plant caps, no growth or death timers that couple systems, no species maximum size (GG2 to GG4, GE8).
- **Code style:** JSDoc types on exports and typed-array fields, no per-frame logging, errors that name the value and the fix, no old code kept for compatibility.

## Decisions (grill of 2026-12-22)

- **GE1 Structure emerges live.** Plants grow in the browser from rules, not from a recording or a plan laid out in advance. This reverses the shared whole-plant bake (GP P6, G66).
- **GE2 L-Py leaves the workflow.** Rules are written once, for the live engine, and tested on a page showing one plant with sliders.
- **GE3 JavaScript first.** A synthetic pass over 3,700 plants of 60 symbols took 3.1 ms in Node to share resources and rewrite, against 2.3 ms in native Rust; organ positions took 2.9 against 2.7 ms. If the engine becomes too slow, try a worker first, then Rust.
- **GE4 A species definition** holds the allowed organs and actions plus the species' own costs, lifespans, branching rules, angle ranges and texture variants.
- **GE5 Rules are small JavaScript functions,** one per symbol, not a text notation with a parser.
- **GE6 A faulty species definition stops the page** with an error naming the species and the field.
- **GE7 Ground energy is the only resource at first.** Costs are stored as a list of resources, so leaf sugar and others can be added later.
- **GE8 Size follows from upkeep.** A plant stops growing when the upkeep of its leaves equals the most it can absorb per second. There is no stated maximum.
- **GE9 Weighted chance picks what to build.** Each legal place has a weight from the species; a seeded draw picks one the plant can afford. The varied structure is the point.
- **GE10 Decisions run about six times per second,** staggered over the plants. Growth and movement are drawn every frame.
- **GE11 A grass leaf is one organ:** sheath and blade in one mesh and one texture with a region for each (as GP G35). The shoot is an invisible attachment axis.
- **GE12 The oldest leaves starve first.** When a plant cannot pay every leaf, it feeds the youngest first. Unpaid leaves wilt and die for good; a plant fed again grows new ones. This replaces whole-plant wilting and recovery (GG5 to GG7).
- **GE13 A dying leaf passes energy on** (proposed by the user). It returns a share of its cost, set by the species, to the next younger leaf on its shoot. It is the first action that builds nothing.
- **GE14 Wilting cascades.** A shoot leans by the average health of its leaves and carries them with it; each leaf adds its own droop from its anchor.
- **GE15 A dead leaf fades where it hangs,** over about a second, set by the species.
- **GE16 A plant dies with its last leaf** and frees its place. Dormancy may become a species action later.
- **GE17 Textures:** each variant has a healthy and a withered image, blended by health. Transparency cuts the outline, for grass too (split or frayed tips, painted within the existing mesh).
- **GE18 Each organ picks its own variant** at birth, from the plant's seed.
- **GE19 Stand-in textures for now.** The user cannot paint until about early January 2027. Generated stand-ins use the final file layout, so painted files replace them without code changes. Do not raise painting questions before then.
- **GE20 Speed target:** 60 fps in Brave with 3,500 full clumps, about 100,000 leaves, with wind on. If it is missed, stop and discuss with the user (fewer or simpler leaves, or fewer plants).
- **GE21 The L-Py model and the whole-clump tools are deleted** once nothing uses them, in the last phase. What shapes a leaf moves into the single-leaf tool.

## Phase 1: Leaves drawn one by one (speed test)

At the end of this phase a dev page draws thousands of separate leaves arranged as grass clumps, and the user knows whether the approach is fast enough. **It decides whether the roadmap continues (GE20).** Nothing in the world changes.

**Facts:**
- Today's clump has 46 lifetime leaves, 29 alive when full grown, at 24 vertices each. A live vertex cost about 3.0 ns and a hidden one 1.6 ns on the user's machine (GP G69), so 100,000 leaves would take about 7 ms if separate instances cost nothing extra. That extra cost is the unknown: small instanced meshes can be slow on a GPU.
- Every leaf follows the same age curves for size, unroll, angle and arch (`dev/lpy/grass.lpy`, `leaf_o`), and width against length is nearly constant (0.067 at rank 1, 0.065 at the plateau). So one leaf baked over its age can be scaled uniformly.
- A leaf is not fully independent: its blade emerges from the older sheaths around it (`emergence_heights` in `dev/plant/grass_geometry.py`), so an instance must carry an emergence value or accept an approximation judged by eye.
- The baked UVs are not uploaded today, and their `v` counts mesh rows, not length, so a texture would be stretched unevenly along the leaf.
- Cut-out transparency is drawn with `discard`, which can cost speed, so the test must use the textures.

### 1.1 Single-leaf bake and stand-in textures (Sonnet, wave 1)

- **Owns:** new `dev/organ/` with its tests, new `assets/organs/`
- **Scope:**
  - Bake one healthy grass leaf in its own frame (anchor at the origin, shoot axis +Z, azimuth 0) over its age, as a `cobeart-vat` file, reusing the leaf shape code of `dev/plant/grass_geometry.py`.
  - UVs: `u` across the leaf, `v` by true length, with fixed sheath and blade regions.
  - A generator for stand-in textures: several variants, each a healthy and a withered PNG with alpha, at least one with a split tip.
- **Must pass:** Python tests: the baked leaf matches the existing generator for a leaf without enclosing sheaths at several ages; `v` is proportional to length within each region; every variant has both images at the same size.

### 1.2 Organ renderer and speed page (Sonnet, wave 2)

- **Owns:** new `render/organ/`, new `dev/organ-bench.html`, new `cobeart-app/test/glade-organ-*.test.js`
- **Scope:**
  - One instanced draw per organ type; an instance is one living organ. It carries placement, age, health, variant, wind phase and what it needs from its shoot and plant.
  - Wilting by health, texture blending, cut-out, dithered fade and the existing wind, including the plant's lean spring.
  - The page fills a floor with synthetic clumps of the shape of today's, with counts, health and wind adjustable, and a benchmark mode that reports GPU ms, CPU ms and fps, side by side with today's grass renderer at the same plant count.
- **Must pass:** `npm test` and fitness; clean console; screenshots of a close-up and of a full floor, next to today's grass; benchmark numbers from headless Chromium in the report, marked as orientation only.

**Phase gate:** the user runs the benchmark in Brave (exact URL in the hand-over) and judges the look.

**Open for the grill:** which instance values are computed per leaf on the CPU and which in the shader; whether the emergence approximation is acceptable; texture size and file layout.

## Phase 2: The growth engine and its single-plant page

At the end of this phase the user can watch one grass plant grow, starve and recover on a page with sliders. The world still shows today's grass.

### 2.1 Engine (Sonnet, wave 1)

- **Owns:** new `engine/`, new `cobeart-app/test/glade-engine-*.test.js`
- **Scope:**
  - A plant's string of symbols with parameters and branches, rewritten by the species' rule functions (GE5).
  - The decision step: collect legal places, filter by what the plant can afford, draw by weight (GE9). It sits behind its own function, so the economy can replace it.
  - Upkeep youngest first, starvation, energy transfer, leaf death and plant death (GE12, GE13, GE16).
  - A pass that turns the string into anchors, directions and shoot lean for the organ renderer (GE14).
  - Species validation (GE6).
- **Must pass:** tests for: the same seed gives the same plant; energy is conserved, counting upkeep and transfer; the size settles under constant supply and grows with a higher absorption limit; under starvation the oldest leaf dies first and a dead leaf never recovers; a fed plant grows new leaves after losing some; different seeds give different structures; each kind of faulty definition is rejected with the species and field named. A timing of 3,500 plants is in the report.

### 2.2 Grass species and single-plant page (Sonnet, wave 2)

- **Owns:** new `species/grass.mjs`, new `dev/plant.html`
- **Scope:** the grass definition, starting from the values in `dev/lpy/grass.lpy` (angles, sizes, tiller positions, jitters). The page grows one plant or a row of seeds, with sliders for the species values, energy supply, speed, seed and wind, and shows the string and the plant's reserve.
- **Must pass:** clean console; screenshots of growth, full size, starvation and recovery for several seeds, next to today's grass at similar sizes.

**Phase gate:** the user judges the plant and its variety on the page.

**Open for the grill:** reserve size and what a seed starts with; how leaf cost, upkeep and the absorption limit relate to today's unit (1 E is one grown plant); weights for leaves against shoots; what a half-built organ does when energy runs out.

## Phase 3: Engine-grown grass in Glade

At the end of this phase Glade grows only engine grass, in both presets, and the old chain is gone.

**Before the WPs (orchestrator):** update `BRIEF.md` (Plants, Rendering, parameters, layout) and commit it as the WP base.

### 3.1 Simulation and world (Sonnet, wave 1)

- **Owns:** `sim/`, `params.mjs`, `main.mjs`, `panel.mjs`, `render/renderer.mjs`, `render/grass/field.mjs` and their tests
- **Scope:** ground, foot and spawning stay as they are. The plant step hands each plant's absorbed energy to the engine, staggered (GE10), and the world draws organs. Values that move to the species leave `params.mjs`. The readout adds the organ count.
- **Must pass:** `npm test`, with energy conserved across ground and plants and seeded runs identical over 30 s in both presets; a browser walk-through with the mouse in both presets, still and moving, with all keys; frame and simulation times in the report.

### 3.2 Remove the old chain (Sonnet, wave 2)

- **Owns:** `dev/`, `render/grass/`, `assets/` and their tests
- **Scope:** delete the L-Py model, exporter, whole-clump bake, its renderer, demo and check pages (GE21). Shared parts still in use (VAT loader and writer, wind, leaf shape) move to where they belong.
- **Must pass:** all gate commands; nothing left refers to a deleted file.

**Phase gate:** the user plays both presets, still and moving, and tunes them. The orchestrator updates the Glade paragraph of `CLAUDE.md`.

**Open for the grill:** how the presets' rates (`r`, `r_maintain`, `decline_rate`) map to species values and what still differs between walking and standing.

## Deferred (not in this roadmap)

- **Next roadmap: a flowering species,** the first with competing organ types and with an organ that changes shape as it opens and withers.
- **Later: the economy** as the decision rule, more resources (leaf sugar, others in the ground), dormancy.
- **Painted textures** from the user (GE19).
- **Carried over from GG:** wind gust tuning and hand-driven wind; the wind clock's loss of precision over long runs; on-site size, spacing, `foot_role`, `R` and `input_power`; spacing once more species exist; both feet, audio, an ellipsoid foot field, automatic preset switching.

## Outcomes

One subsection per phase: commit ids, test results, decisions, lessons, and the next phase's base commit.
