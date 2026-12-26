# Glade metabolism roadmap (GM)

Load the `orchestrate` skill before any implementation work. The user names the phase to run.

**Roadmap ID:** `GM`. Scope: grass plants live by water, light and energy instead of one ground energy and a weighted draw. The implementation ends with Phase 3; tuning both presets waits for the arena. Decisions are numbered `GM1`, `GM2` and so on.

**Status (2026-12-26):** Phase 1 done and merged to `main`. Phase 2 done and merged; the user looked at it in the app and found nothing off. Phase 3 done and merged. Phase 4, tuning, is deferred by the user until they can test in the arena; implementation goes on without it.

**Sources:**
- `BRIEF.md` in this folder is the source of truth for behaviour. It describes the model as of Phase 2.
- **Reference model:** `/home/david-james/Desktop/CoBeART/implementation/glade/economy_simulation/` (local, gitignored, so read it by absolute path from a worktree). A throwaway simulation of this model. `PREVIOUS_RESULTS.md` holds the formulas ("The model as built"), `SEEDING.md` the cap and seeding. `plant.mjs`, `light.mjs`, `roots.mjs` and `seeding.mjs` hold the rules; `final.mjs` and `phase1.mjs` print the reference numbers below; `today/` holds the engine as it was before GM. Port the rules, not the code: it is unoptimized and full of counters and switches for comparisons.
- Completed roadmaps are archived in `implementation/glade/archive/` (local too): `ENGINE_ROADMAP.md` (`GE`), `GRASS_ROADMAP.md` (`GG`), `PLANTS_ROADMAP.md` (`GP`), `GLADE_ROADMAP.md` (`GL`). Quote what a brief needs.

## The idea

A plant's goal is to proliferate. Water comes from the foot and keeps leaves alive. Light falls from straight above, and leaves turn it into energy. Energy pays for leaves, side shoots, roots and seeds. At each decision a plant values every project by what it will yield later, discounted to now, and pays the best first. Size, shape and spread follow from that; nothing states them. The ideas come from the user's economy simulator (`/home/david-james/Desktop/24-economy-simulator`, C#, read-only); no code is taken from it.

## Project facts

- **Worktree base:** `.claude/settings.local.json` sets `worktree.baseRef: "head"`. An agent's worktree starts from the HEAD of the folder the orchestrator's shell is in.
- **Ports:** `3000 + 100 * phase + wp`; 3000 is the orchestrator's. Start a hub with `PORT=<port> node server.js` from `cobeart-app/` and stop it by PID.
- **Worktrees:** run `npm ci` in the worktree's `cobeart-app/` before tests or a hub. `dev/out/` is gitignored.
- **Browser checks:** use `playwright-core` from the npx cache with headless Chromium and `--use-angle=gl-egl --ignore-gpu-blocklist`. For speed figures set `__NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia` and check that the GPU name is the RTX 4070; the laptop's default is Intel. Screenshots go under the repo's `.playwright-mcp/`. The user judges looks and frame rate in Electron (`npm start`). Target: Chromium only.
- **Files no WP edits:** `ROADMAP.md`, `BRIEF.md`, `CLAUDE.md`.
- **Gate commands**, from the repo root unless noted, each capped with `timeout`:
  - `cd cobeart-app && npm test`
  - `node scripts/fitness.mjs` and `node --test scripts/fitness.test.mjs`

### Constraints every agent follows

- **Fitness rules:** nothing under `public/worlds/`, including `.md`, may contain a socket client call, the socket library name or a hub namespace path. No literal `3000` in non-test `.js` or `.html` under `public/`.
- **Modules:** ES modules without a bundler. `engine/`, `sim/`, `species/` and `params.mjs` never touch the DOM, `window` or WebGL. Tests are CommonJS files in `cobeart-app/test/` that `import()` the modules. Runtime code never imports from `dev/`.
- **Engine boundary (GE3):** the engine takes and returns plain numbers, objects and typed arrays, and knows nothing of the renderer.
- **Randomness:** seeded per plant; the same seed and foot path give the same glade.
- **Emergence (GE8, GG3, GG4):** no plant cap, no growth or death timers that couple systems, no species maximum size.
- **Balance:** water and energy are booked. After every step, what plants and ground hold changes exactly by what came in and went out.
- **Code style:** JSDoc types on exports and typed-array fields, no per-frame logging, errors that name the value and the fix, no old code kept for compatibility.

## Decisions (brainstorm and grill of 2026-12-24)

**Resources**
- **GM1 Two resources.** Water is today's ground energy under a new name, the performer's only influence. Energy is made only by photosynthesis. No sugar, no nutrients.
- **GM2 Water is a need.** Every living leaf uses it at all times, youngest leaf first. A leaf without it wilts at today's rate.
- **GM3 Energy pays for building.** Leaves and roots also need a little upkeep in energy. Without energy a plant stops growing and wilts about 20 times more slowly than without water.
- **GM4 Standing: photosynthesis costs extra water,** 60% of a leaf's water use, which the plant may skip when water is dear. Walking has no such part, so its death stays quick. The presets share one model and differ only in values.
- **GM5 The energy store is capped at 20 full-size leaf costs,** the same for every plant. A leaf whose energy would not fit does not photosynthesize and saves its extra water.
- **GM6 Shade may be the main limit in a dense glade,** water for lone plants.

**Light**
- **GM7 Light is a condition, not a stock:** constant, arena-wide, from straight above. A leaf earns by the light it catches. Each new leaf or shoot compares 3 seeded placements and offers the best one.
- **GM8 Light is computed locally** (the user's point: leaves further away do not matter). It lives in a coarse map of columns and height layers. Each plant refreshes only the cells its own leaves cover, on its own decision turn. The whole map is never rebuilt.

**Decisions of a plant**
- **GM9 Direct actions:** photosynthesize (per leaf), drop a leaf, wait. **Projects:** leaf, side shoot, root, seed.
- **GM10 Projects are paid in parts** at each decision, best return first, each at most at its own building speed. Only the unpaid rest counts as cost. Payments stay when a project pauses; 30% comes back if its place dies. An unfinished organ is not drawn.
- **GM11 Returns are discounted future yields** (the formulas of the reference model). A project is paid only while it is worth more than what is left to pay.
- **GM12 Three rules without which plants do not stop growing:** a leaf's worth subtracts the light it takes from its own plant; a place keeps its chosen placement until built; a leaf's cost follows its area, not its length.
- **GM13 A dropped leaf is dead at once** (no yield, use or shade) and plays the normal wilting and fading. Only the oldest living leaf of a shoot can be dropped, never the last. Its place does not regrow.

**Roots and seeds**
- **GM14 Roots are invisible** and raise both how fast a plant takes up water and the area it draws from. Unit n costs n cubed.
- **GM15 A seed is a project like a leaf.** A finished seed waits on the plant and tries one random place per decision until it lands on free, wet ground; meanwhile no second one is started. The parent pays all the energy the seedling starts with. The ground pays its water. A waiting seed is not drawn.
- **GM16 Seedlings start with a store of 2** full-size leaf costs, for a quick start. For seeds without a parent this energy comes from nowhere.
- **GM17 Automatic seeding stays, for founders:** 400 per m² and s in walking as today, since plants there cannot follow the foot; 15 in standing (150 today) once plants seed themselves.
- **GM18 No runners.** Side shoots already spread a plant.
- **GM19 Standing grass may outlast the foot by about 60 s** (about 40 s today).

**Phase 1 grill (2026-12-24)**
- **GM20 Light view without grass.** While `E` shows the light, only the light map is drawn; the water view keeps the grass on top.
- **GM21 A dropped leaf does not lean its shoot.** Only living leaves and leaves that died of shortage count toward the lean, so lean always signals shortage.
- **GM22 Ground names say water, now.** `E_cap` becomes `water_cap`, `E_spawn_min` `water_spawn_min`, `input_power` `water_input`; `ground_half_life_s` stays. The panel's unit E becomes `water` (`water/m²`, `water/s`); the numbers do not change. Below, "E" in a unit means one unit of water.
- **GM23 Slider groups.** The grass sliders sit in the subfolders water, energy and light, decisions, and shape; each `GRASS_VALUES` entry names its group.
- **GM24 Light follows the drawn blade:** shortened by its enclosed length and bent at the collar. The enclosing height is fixed at the leaf's birth (the longest sheath of the older living leaves on its shoot).
- **GM25 Settled by the orchestrator:** the worst step of the speed target is the largest of the last 3 s before 30 s. The extinction is a grass value and live. A plant's available water is what lies in the four cells it draws from.

- **GM26 Speed (the user, after 1.4):** Phase 1 goes on although the mean step is about 1% above 5 ms. The optimization review at the gate looks for savings, and the orchestrator measures again before the hand-over.
- **GM27 Crowded plants stop when their size is steady** (the user, after 1.4): the mean area changes by less than 5% over the last quarter. Single late leaves are fine. Lone plants bear none.

**Phase 2 grill (2026-12-24)**
- **GM28 Frame rate after the model is complete.** Measure and profile once roots and seeds are in, then improve what is slow. Since 2026-12-25 that has a phase of its own (GM34).
- **GM29 A drop's gain is what the store can take:** `min(recover_share * size, room in the store)` times the value of energy. With a full store it is zero. Over 3 seeds crowded plants end about 2% larger; the reference model does not have this rule.
- **GM30 Six new sliders:** `root_uptake`, `root_upkeep`, `root_reach_mm`, `root_cost_power` (group water), `seed_worth`, `seed_range_mm` (group decisions). The least root build time (3 phyllochrons) and the worth of the first root (1) are constants. `absorb_max` goes, which makes 31 grass values.
- **GM31 Root reach is in mm of ground,** the same for every plant: neither `plant_scale` nor the size draw changes it.
- **GM32 A seed carries what was paid for it.** (An unpaid root or seed takes the present cost at every step, or a brief slider move would stay for the plant's life.) If `seed_store` changes while a seed is under way or waiting, its seedling still starts with the energy its parent paid for.
- **GM33 Settled by the orchestrator:** the engine knows no ground cells; the simulation tells a plant what the ground can supply to its present root units and to one more. A plant's supply is what lies in the cells its roots reach (GM25 said the four cells it draws from). A seed lands uniformly in a disc of radius `seed_range_mm` around its parent, one try per decision; outside the arena, on dry ground or too close to a plant it fails and is kept. Plants' seeds are sown before the automatic ones of the same step.

**Superseded:** GE7, GE9 and GE29 (weighted draw and saving up), GE33 (paid at the start), GE34 (cost by length), GE35, GE36 and GE41 (shoot weights), GE13 and GE37 (a dying leaf's share now goes to the plant's store), and the drawing order's cap `absorb_max` in GE48 once roots exist; for a dropped leaf also today's rule that every fading leaf counts toward the lean. There is no switch back to the old rules.
- **GM34 A phase for the foundations and speed, before tuning** (the user, 2026-12-25). What is laid here carries every later species, so each part of the model is discussed openly with the user, for better algorithms and not only faster code. It comes before tuning because such changes can alter how the grass grows.

**Phase 3 discussion (2026-12-25)**
- **GM35 No target figure** (the user). Phase 3 goes as far as avoiding needless work goes, in the spirit of GM8. Fewer polygons or simpler computation are a later resort.
- **GM36 The graphics card does the motion between decisions.** The CPU writes a leaf only when its plant decides. Growth is unchanged.
- **GM37 A plant drinks once per decision,** on its own turn, for the time it is owed. Until now needs came before reserves and older plants before younger in every step (GE48); on scarce ground the order of turns now decides.
- **GM38 A settled plant is checked at every turn, not less often** (the user's idea). Waiting longer between decisions would make settled plants slower than growing ones to notice worse conditions. A quick check skips the full decision only while the plant is settled and well supplied; it must also notice better light, such as after a neighbour's death.

## Values and reference numbers

Energy is counted in full-size leaf costs, water in E as today.

| value | standing | walking |
|---|---|---|
| water of a full-size leaf, E/s (today's upkeep) | 0.0075 | 0.075 |
| share of it for photosynthesis | 0.6 | 0 |
| leaf income in full light, 1/s | 1.225 | 8.75 |
| leaf upkeep, 1/s | 0.07 | 0.5 |
| interest `rateBase` / `rateHunger`, 1/s | 0.17 / 0.1 | 1 / 0.4 |
| horizon, s | 3 | 1 |
| root uptake per unit, E/s | 0.055 | 0.5 |
| root upkeep per unit, 1/s | 0.02 | 0.08 |
| automatic seeding `lambda_max`, Phase 1 / Phase 2 | 150 / 15 | 400 / 400 |

Both presets: water reserve 0.1 E; value floor 0.02 water, 0.3 energy; d 0.5 water, 0 energy; wilting 1 s without water, 20 s without energy; share recovered 0.3; 3 placements; extinction 1; root reach 56 mm times the square root of the units; least root build time 3 phyllochrons; first root worth 1; seed worth 3.6; seed range 1200 mm; phyllochrons as today. Light map: 25 mm columns, 24 layers of 30 mm, 4 points per blade.

Means of 3 seeds, foot still at z = 100 mm, 6 x 6 m arena. Plant area is in full-size leaves; "tenth" is the time after the lift until a tenth of the leaf area is left.

| | today | Phase 1 (no roots, no plant seeding) | Phase 2 (complete) |
|---|---|---|---|
| standing at 30 s: plants / r90 mm | 3016 / 2824 | 3237 / 2918 | 3474 / - |
| standing plants at 10 / 20 s | 1220 / 2272 | - | 836 / 2512 |
| standing leaf area at 10 / 20 / 30 s | 7922 / 22728 / 35543 | - | 4082 / 23483 / 40229 |
| standing plant area, lone / crowded | 14.3 / 14.1 | 16.9 / 13.2 | 12.2 / 12.8 |
| standing, tenth | 42 s | more than 45 s | 62 s |
| walking at 20 s: plants / r90 mm | 440 / 1050 | 645 / 1278 | 668 / - |
| walking plant area, lone / crowded | 14.8 / 14.4 | 15.5 / 12.7 | 11.5 / 12.2 |
| walking, tenth / last plant gone | 10 / 15 s | 8 / 16 s | 8 / 10 to 17 s |

Phase 1 fixes a plant's uptake at today's `absorb_max` (0.15 standing, 1.5 walking) and charges no root upkeep.

**Phase 1 targets:** the same runs of the simulation with the blade geometry of 1.1 (enclosed blades shortened, bent at the collar). Standing: 3247 plants, r90 2921 mm, lone 16.8, crowded 12.8. Walking: 663 plants, r90 1295 mm, lone 15.3, crowded 12.2, a tenth of the area after 8 s. Of the walking plants, 1 to 3 are left 15 s after the lift and at most one after 20 s; that last one can live until 27 s (6 seeds).

**The simulation is not exact truth for the engine.** It ignores plant rotation, size jitter and `plant_scale`, rebuilds its light map all at once, and does not show dead leaves. Differences above 10% are explained before a test's expected number is changed.

**Speed target:** in a full standing glade (30 s, foot still) on this laptop, a simulation step averages at most 5 ms and never takes more than 10 ms, measured in Node after warm-up with nothing else running. Today: 2.6 ms on average. The simulation: 10 ms, with peaks of 49 ms. If the target is missed, stop and discuss it with the user.

## Phase 1: Water, light and energy

At the end of this phase the world's grass lives by the new model, without root growth or seeds from plants. The user judges a working glade.

**Facts:**
- A plant's rotation and random size are made in `render/field.mjs` today (`rotation`, `sizeUnit`), so the simulation does not know where a leaf really is. The light map needs them.
- `render/organ/leaf-shader.mjs` and `dev/organ/leaf_curves.py` define where a blade is. The simulation's `geometry.mjs` is a light version with 4 points per blade.
- `collectOffers` asks only the pending place (a shortcut for saving up). With the economy every place is asked at each decision.
- `Species` already stores costs as lists per resource (GE7).
- Checked 2026-12-24 at `bdb1beb`: 222 tests and the fitness rules pass, and `phase1.mjs` reprints the Phase 1 reference numbers exactly. Today's step in the full standing glade: mean 2.7 ms, worst 5.6 to 6.3 ms over the last 3 s.
- `geometry.mjs` leaves out two things the renderer draws. A blade enclosed by older sheaths is shorter by the enclosed length; adding this moves the reference numbers by less than 4%. The blade also bends at the collar over its first 15%, which shifts the rest of it by an estimated 11 to 12 mm at the widest angle, more than 1.1's 10 mm tolerance, so `blade.mjs` must include the bend.

### 1.1 Light map (Sonnet, wave 1)

- **Owns:** new `engine/light.mjs`, new `engine/blade.mjs`, new `cobeart-app/test/glade-light.test.js`
- **Interface** (metres in plant coordinates, mm in the arena, ages in phyllochrons):
  - `blade.mjs`: `BLADE_POINTS` (4), `MATURE_AGE` (3), `REFERENCE_AREA_MM2`; `bladePoints(shoot, leaf, age, enclosing_m, out)` with an engine `S` symbol and leaf; writes x, y, z (m) and projected area (m²) per point.
  - `light.mjs`: `createLightMap(arena, extinction)`, its field `extinction` may be changed at any time; a blade is `BLADE_STRIDE` integers of an `Int32Array` from index `at` on; `placeBlade(map, plant, shoot, leaf, age, enclosing_m, blades, at)` with `plant` as `{x, y, rotation, mmPerModelMetre}`; `enterBlade(map, blades, at, sign)` adds (1) or removes (-1) it; `caughtArea(map, blades, at, inMap)` in mm²; `fullLeafArea(mmPerModelMetre)` in mm², by which callers divide; `createOwnIndex(map)`, `fillOwn(own, map, blades, slots)`, `clearOwn(own)`, `takenFromOwn(own, map, blades, at, index = -1)` in mm²; `caughtByOwn(own, count, mmPerModelMetre, out)` in full-size leaves; `bladeArea(blades, at)` in map units; `addCanopy(map, index)`; `COLUMN_MM`; `groundLight(map, out)`, the share of light that reaches the floor per column.
  - Areas are whole units of 0.01 mm² in 32-bit integers. The map holds `shade`: twice the leaf area above the middle of each cell, 25 levels per column, level 0 the floor.
- **Scope:** pure modules.
  - `blade.mjs`: the 4 sample points of a blade and their projected areas, from the leaf, its shoot and its age, in plant coordinates; then in the arena from the plant's position, rotation and scale. Wind and leaning by poor health are ignored.
  - `light.mjs`: `createLightMap(arena, extinction)`, adding and removing a blade, the light a placed or a candidate blade catches, and the light it takes from other blades of the same plant. Leaf area is stored in whole units (integers), so that removing a blade restores the map exactly. Adding or removing touches only the blade's own columns. Half of a cell's own layer counts as above it, and a blade never shades itself.
  - Light is returned relative to the plant's own full-size leaf, so that size jitter and `plant_scale` do not change a plant's economy. The shade it casts uses its real size.
- **Must pass:** a lone level blade catches its full area and one under known leaf area catches `exp(-k * area above)`; adding and removing 10,000 random blades in mixed order returns the map to all zeros; caught light equals a brute-force sum over all blades (1e-6); blade points lie within 10 mm of the reference placement in `dev/organ` for ages 0 to 7 (compare with a small committed fixture, made once); a change to a blade alters no column it does not cover.

### 1.2 Prices and returns (Sonnet, wave 1)

- **Owns:** new `engine/economy.mjs`, new `cobeart-app/test/glade-economy.test.js`
- **Interface:** `price(x, deadly, floor, rates)` with `rates` as `{base, hunger}` gives `{value, interest}`; `delayFactor(interest, delay)`; `presentValues(prices, delay)` with `prices` as `{energy, water}`, and `yieldWorth(worth, flows, light, size)` of its result, together the reference's `leafWorth`; `flows` as `{income, photoWater, water, upkeep}` per second of a full-size leaf (`water` is the part always needed); `projectReturn(worth, left, energyValue)`; `payProjects(store, projects, dt)` with projects as `{ratio, left, rate}` gives one payment per project, in the given order.
- **Scope:** pure functions, ported from the reference model's `price`, `delayFactor` and `leafWorth`: value and interest of a resource from supply over demand; worth of a leaf from its light, size and delay; return of a project on what is left to pay; the order in which projects are paid and how much each gets from a store. Project kinds are not named in it, so roots and seeds need no change here.
- **Must pass:** equal to the reference functions on a grid of inputs (1e-12; numbers committed as a fixture); a scarcer resource is never worth less; a later yield is never worth more where one interest applies (with two, a water cost can fall faster than the income); payments never exceed the store, the rest due or the building speed; a project with a return of 1 or less gets nothing.

### 1.3 Water names, and place and size of a plant in the simulation (Sonnet, wave 1)

- **Owns:** `sim/state.mjs`, `sim/field.mjs`, `sim/plants.mjs`, `sim/step.mjs`, `params.mjs`, `render/field.mjs`, `render/renderer.mjs`, `render/shaders.mjs`, and `cobeart-app/test/glade-*.test.js` with `test/helpers/glade-sim.js` as far as they use the renamed names or the new fields
- **Scope:**
  - GM22: the three ground names, `totalEnergy` to `totalWater`, `u_eCap` to `u_waterCap`, and the texts and units of the ground parameters. No behaviour changes. The grass values, `seed_energy` and `totalPlantEnergy` stay for 1.4.
  - Rotation (`rotation`, rad) and the size draw (`sizeUnit`, -1 to 1) become typed fields of the plant pool, derived from the plant's seed in `sim/`, which never imports from `render/`. The renderer reads them instead of drawing its own and keeps only the sway frequency.
- **Must pass:** no old ground name is left under `public/worlds/glade` code or in the tests; the grown glade is unchanged (plant positions, seeds and strings after 10 s in both presets equal the base commit's); equal seeds give equal rotation and size; they stay with their plant when the pool compacts and grows; `size_jitter` stays live; the spread of both is as today; existing tests pass.

### 1.4 The living plant (Opus, wave 2)

- **Owns:** `engine/plant.mjs`, `engine/species.mjs`, `engine/string.mjs`, `engine/pose.mjs`, `species/grass.mjs`, `sim/plants.mjs`, `sim/step.mjs`, `params.mjs`, their tests and `cobeart-app/test/helpers/`, `cobeart-app/test/glade-scenarios.test.js`; `dev/plant-row.mjs` and `dev/plant.html` only as far as needed to keep the page running; new `dev/step-bench.mjs`; deletes `engine/decision.mjs`
- **Uses:** 1.1, 1.2, 1.3
- **Why Opus:** the order within a step, the bookkeeping of two resources and the death of leaves depend on each other.
- **Scope:** GM1 to GM13, GM16, GM21, GM23 (the group of each value) and GM25.
  - Order of a decision: take in water, prices, water and photosynthesis (youngest leaf first), energy upkeep, wilting, deaths, dropping, payments, finished projects.
  - The species states resources, needs, income and costs. The rules `A` and `B` keep offering places; their weights go, and so do `leaf_weight`, `ageing_factor`, `side_weight`, `generation_factor` and `transfer_share`. `seed_energy` becomes `seed_water`. New values join `GRASS_VALUES` with ranges and descriptions, so the panel and the `D` dump show them.
  - The oldest leaf of a short shoot still wilts first (GE30), and damage stays (GE31). A dropped leaf stops counting at once but runs through the normal wilting and fading.
  - Drawing water keeps today's two passes, oldest plant first, with fixed uptake.
  - `dev/step-bench.mjs` prints mean and worst step time and the split between ground, light and plants.
- **Must pass:** both balances after every step in the scenario tests; two runs with one seed are equal; Phase 1 target numbers (below) within 10%; walking has at most 1% of its plants left 20 s after the lift and none after 35 s; plants stop growing over the last quarter of 50 s, standing (lone: no births; crowded: GM27); with a full store a leaf makes no energy and saves its extra water; without light a watered plant stops growing and outlives one without water at least 5 times; a dropped leaf casts no shade at the next refresh and is still drawn while it fades; the light map is all zeros after the last plant is gone; the speed target.

### 1.5 Seeing the economy (Sonnet, wave 3)

- **Owns:** `main.mjs`, `panel.mjs`, `render/renderer.mjs`, `render/shaders.mjs`, `dev/plant.html`, `dev/plant-row.mjs`, `index.html` (its comment on `E`), `engine/light.mjs` (one new function for shade over the whole map, and its test in `glade-light.test.js`), `cobeart-app/test/glade-species-page.test.js`
- **Uses:** 1.4
- **Scope:** `E` cycles off, ground water, light. The light view shows how much light reaches the ground, per column, without the grass (GM20). The grass sliders are grouped (GM23). The single-plant page lists stocks, the value of each resource, and the open projects with their return and the share already paid; it gets sliders for the new values and a slider for shade from above.
- **Must pass:** browser check of the world and the plant page without console errors, with screenshots of all three views; the readout's numbers equal the plant's state; the light view is fully lit without plants, reads `exp(-k * area above)` for a column under a known leaf area, and a single plant off the arena's centre darkens the map where the plant is drawn (D18 orientation).

**For the user at the gate:** a standing and a walking glade in `npm start`, the light view, and the plant page. Expected: leaves turn into gaps, and middle plants have fewer leaves than lone ones. Whether that looks better is the user's call.

## Phase 2: Roots and seeds

At the end of this phase the model is complete.

**Facts (checked 2026-12-24 at `4b06ceb`):**
- 280 tests and the fitness rules pass. The reference model reprints its Phase 2 numbers exactly.
- Step bench: mean 3.97 ms, worst 5.68 ms (3240 plants), so about 1 ms is left for this phase.
- Frame rate: a full standing meadow in headless Chromium on the RTX 4070 runs at 232 fps uncapped at 2112 x 2100 pixels, the size of the app's canvas (script 4.2 ms, GPU 2.2 ms per frame). The 45 fps the user saw therefore do not come from the simulation or the drawing. Probably the Electron window's presentation; not measured.
- The reference model with roots but without seeds from plants (`lambda_max` 150 / 400), means of 3 seeds. Standing: 1253 / 2401 / 3211 plants at 10 / 20 / 30 s, lone 18.3, crowded 13.1. Walking: 589 / 669 plants at 10 / 20 s, lone 16.4, crowded 12.2, a tenth of the area after 8 s. With a single root unit: lone 8.6 and 6.6. These are the targets of 2.1; the lone 12.2 holds only once plants also pay for seeds.
- **Corrected targets.** The reference's `geometry.mjs` lacks the enclosed length and the collar bend of `blade.mjs`, as in Phase 1. With the app's `bladePoints` in a copy of it, means of 3 seeds (without roots this copy gives Phase 1's targets exactly: 3247, 16.8, 12.8):

  | | 2.1: roots, no plant seeds | 2.2: complete |
  |---|---|---|
  | standing plants at 10 / 20 / 30 s | 1258 / 2399 / 3230 | 842 / 2531 / 3500 |
  | standing leaf area at 10 / 20 / 30 s | 8654 / 24191 / 36260 | 3952 / 22604 / 38070 |
  | standing plant area, lone / crowded | 17.8 / 12.3 | 13.8 / 12.0 |
  | walking plants at 10 / 20 s | 593 / 693 | 653 / 698 |
  | walking leaf area at 10 / 20 s | 6579 / 7758 | 6971 / 7629 |
  | walking plant area, lone / crowded | 15.4 / 11.9 | 15.1 / 11.5 |
  | walking, tenth | 8 s | 8 s |
  | standing, tenth | - | 63 s |

  The lone plants of the complete model: 6 seeds, every seed leaves the scene and is tried in the decision that finishes it. The 12.2 and 11.5 of the reference's `lone` run (11.6 and 11.5 with the app's blades) are not lone plants: their seeds root on the same square metre, and the mean takes in the offspring.

  These replace the uncorrected Phase 2 numbers above and in "Values and reference numbers" as what the engine is held against.
- Reach that does not grow with the units changes these numbers by less than 5%, so only a test on scarce water can see it.

### 2.1 Roots (Sonnet, wave 1)

- **Owns:** new `engine/roots.mjs`, `engine/plant.mjs`, `engine/projects.mjs`, `engine/slots.mjs`, `engine/species.mjs`, `species/grass.mjs`, `sim/plants.mjs`, `sim/state.mjs`, `cobeart-app/test/glade-*.test.js` and `test/helpers/glade-*.js`, new `cobeart-app/test/glade-roots.test.js`; `dev/plant-row.mjs` and `dev/step-bench.mjs` only as far as needed to keep them running
- **Scope:** GM14, GM29, GM31, GM33 and the four root values of GM30.
  - A plant starts with one root unit. Unit n costs `n ** root_cost_power` (default 3); the first is worth 1. A species states `roots: {uptake, upkeep, reach_mm, cost_power}`; `water.uptake` goes.
  - The plant remembers the energy it paid into its roots, so that a live change of `root_cost_power` moves no energy. `plantEnergy` counts it. Everything is lost with the plant's death.
  - Root upkeep joins the leaves' upkeep in the price of energy, in the room for photosynthesis and in `payUpkeep`.
  - One root project at a time, always open, cost fixed from the first payment on, rate cost / (3 phyllochrons), delay left / rate, worth as in the reference: extra water per s at the price of water, less the upkeep of one unit at that of energy, each discounted.
  - `Surroundings` gets the water per s the ground can supply to the present units and to one more. Reach is `root_reach_mm * sqrt(units)`; cells count whose centre lies within, at least the plant's own. What n units can be supplied is `min(n * uptake, water in those cells / horizon)`.
  - Drawing keeps the two passes, oldest first. The first unit's share is drawn from the four cells as today, the others' evenly from the cells in reach. A short cell is not made up by the others.
  - The pool mirrors a plant's root units; uptake follows live from them and the species. The cells in reach are kept per plant, are found anew when the units or the reach change, and move with the plant when the pool compacts or grows.
- **Structure:** a project no longer has to be one leaf at a place. The root project belongs to the plant, has no blade and no light, and stays out of the string. 2.2 adds a seed the same way and must need no further restructuring. All mirrored values (`water`, `need`, `alive`, units) are written in one function, used by `stepDue` and `appendPlant`. The uptake is defined once, for `demand` and for `draw`.
- **Must pass:** both books exact after every step, also while the four root values change live and through deaths; equal runs; the reference numbers for roots without seeds (Facts) within 10%; on scarce water, plants with reach grow larger than with units that add uptake only; no cell below zero; reached cells equal a brute-force search, also at the arena's edge and for `h` 200; after compaction, pool growth and a live reach change every plant's cells equal freshly found ones; the root project's return equals the reference formula computed independently in the test; a full store drops no leaf for a gain it cannot take; the speed target; the plant page loads and runs without console errors.

### 2.2 Seeds from plants (Opus, wave 2)

- **Owns:** `engine/plant.mjs`, `engine/projects.mjs`, `engine/species.mjs`, new `engine/seeds.mjs` if useful, `species/grass.mjs`, `sim/plants.mjs`, `sim/state.mjs`, `sim/step.mjs`, `params.mjs`, `cobeart-app/test/glade-*.test.js` and `test/helpers/glade-*.js`, `dev/plant-row.mjs` as far as needed to keep it running, `dev/step-bench.mjs` (it repeats the order of `step` and the turn rule of `stepDue`; keep it true)
- **Uses:** 2.1
- **Why Opus:** energy moves between plants while the pool changes size.
- **Scope:** GM15, GM17, GM32, GM33 and the two seed values of GM30. The seed project costs `seed_store` + the first leaf's area + 1 for the first root (3.09), its rate is cost / phyllochron, and its return is `seed_worth / (left to pay * value of energy)`, without a delay. Automatic seeds and plants' seeds share one function for threshold, spacing and water payment. The parent pays exactly what the seedling holds. Standing `lambda_max` becomes 15.
- **Must pass:** the corrected targets of the complete model (Facts) within 10% (plants at 10, 20 and 30 s standing and at 20 s walking; lone and crowded area; leaf area); balances and equal runs; no two plants closer than `min_spacing_mm`; a surrounded plant holds one finished seed and its store stays at or below the cap; an unfinished or waiting seed is lost with its parent and booked; a seedling whose seed was paid before `seed_store` changed holds what was paid; `energySeeded` counts only plants without a parent; energy a parent pays equals what its seedling holds, plant by plant; seeds that fail (outside, dry, too close, cell too poor) cost nothing and stay; two seeds landing in one cell in the same step keep the spacing; the speed target.

### 2.3 Readouts for roots and seeds (Sonnet, wave 3)

- **Owns:** `dev/plant.html`, `dev/plant-row.mjs`, `cobeart-app/test/glade-species-page.test.js`
- **Uses:** 2.2
- **Scope:** root units, reach, the seed's progress and the number of seeds released on the single-plant page, where a finished seed always lands and leaves the scene.
- **Must pass:** browser check without console errors; the readout's numbers equal the plant's state.

## Phase 3: Foundations and speed

The reviews of Phases 1 and 2 made the code faster but had to keep its results. This phase may change how the model works where the user agrees. It runs in three parts; WPs are written after the second.

**1. Measure.** Nothing is discussed on guesses. The user's own test of Phase 2 turned nothing up (2026-12-25): about 85 fps in a full standing glade, tuning stays in Phase 4. First results are under Outcomes, Phase 3.
- Tools, local and gitignored, in `/home/david-james/Desktop/CoBeART/implementation/glade/phase2_tools/`: `appbench.cjs` (`node appbench.cjs headless|electron <port>`: grows a standing glade for 32 s, then prints fps, script and GPU time; `electron` opens the app window), `g_ref2.mjs`, `g_ref_roots.mjs` and `g_long.mjs` (the reference model with the app's blade geometry, which gave the corrected targets), `optional.patch` (the small reserves of gate stage C, against `44f484a` with its recommended patch). In the repo: `dev/step-bench.mjs`.
- The visible Electron window on the RTX 4070, with the user's screen unlocked: the user saw about 45 fps, while headless Chromium draws the same meadow at about 265 fps (Phase 2 Outcomes). Find what makes the difference.
- What a step and a frame cost by part, and how each grows with the number of plants, leaves and species, also at the slowest stretch (20 to 25 s) and with wide roots.

**2. Discuss each part with the user** (`grill-me`). First what to design for: plants, species at once, frame rate, and the machine of the show. Then, part by part, what it does, what it costs, how it scales and what else could do the job. Starting points, none of them measured:
- **Decisions of the plants:** every living plant decides about 6 times a second. Settled plants could decide less often than growing ones, or when something around them changes.
- **Light and shade:** how fine the light map must be, and whether every leaf must be read at every decision.
- **Ground water:** whether water must spread at every step and at this resolution; `spill` scans the whole grid in every substep.
- **Roots:** the cells in reach per plant. `root_reach_mm` 400 with `root_cost_power` 1 took 13.5 ms per step against 4.8 ms at the defaults in the same loaded run.
- **Where it runs:** whether the simulation can run beside the drawing (a worker) instead of within a frame, and how plants are kept in memory.
- **Drawing:** whether dense grass needs every leaf.
- **Room for other species:** which choices would stand in the way of several organ types and rules with several offers (see Deferred). Do not build for them on guesses.
- The reserves listed in the Outcomes of Phases 1 and 2.

**3. Build** what the user picks, as WPs with waves, and hold it against the reference numbers. Where growth changes on purpose, new numbers replace them, with the user's agreement.

**Work packages** (discussed with the user on 2026-12-25; built one by one, the time each saves is measured on its own and recorded in the Outcomes)

### 3.1 Leaves are written when their plant decides (Opus, wave 1)

- **Owns:** `engine/pose.mjs`, `engine/blade.mjs`, `render/field.mjs`, `render/glsl.mjs`, `render/renderer.mjs`, `render/organ/leaf-layout.mjs`, `render/organ/leaf-shader.mjs`, `render/organ/leaf-renderer.mjs`, `main.mjs`, `dev/plant.html`, `dev/plant-row.mjs`, `dev/organ-bench.html`, `dev/organ-check.html`, `cobeart-app/test/glade-engine-pose.test.js`, `glade-grass-field.test.js`, `glade-organ-layout.test.js`, `glade-species-page.test.js`
- **Why Opus:** two states per leaf, births and deaths between them, and buffers that must stay in step with the simulation.
- **Scope:** GM36. Today `packLeaves` rewrites and uploads every record in every frame, about half of the thread.
  - A record holds what stays constant plus both ends of what moves between the plant's last two engine steps (shoot axis, health, fade, enclosed length, sheath offset), and the leaf's birth in place of its age. The plant table, still written per frame, carries the posed clock and the share `alpha` of the interval; the shader derives the age and blends the ends.
  - Records lie by turn group, the plants that decide in the same step (`isDue` in `sim/plants.mjs`: `(id + tick) % engineInterval(dt)`). A frame rewrites and uploads only the groups whose turn came since the last one. Groups are packed without holes; the draw is one instanced call per group or better.
  - A plant keeps its row in the plant table for life, since pool slots shift when plants go.
  - Everything is rewritten after a reset, a change of `dt` that changes the interval, and a new species. `plant_scale` and `size_jitter` stay live. A leaf born within the interval stays hidden until its birth. A new plant shows no later than its first engine step.
- **Must pass:** `npm test`; fitness; for random plants of both presets over whole lives (growth, wilting, drops, death), what the shader's arithmetic gives from the new records, computed in the test at alpha 0, 0.25, 0.5, 0.75 and 1, equals the old `poseLeaves` at the base commit: exact to float32 at 0 and 1, and in between base heights within 1 mm, health and fade within 0.03, axis within 0.01; after every frame of a random run with 0 to 5 steps per frame, resets, `dt` and species changes, the buffers equal a full rewrite; a leaf not yet born is not drawn; only the due groups are uploaded (count the bytes); same screenshots of world and plant page before and after within 1% of pixels, wind off, without console errors; `packLeaves` plus upload in Node or the browser at least 4 times faster at 67,000 leaves.

### 3.2 Plants drink on their own turn (Sonnet, wave 1)

- **Owns:** `sim/plants.mjs`, `sim/state.mjs`, `sim/step.mjs`, `dev/step-bench.mjs`, `cobeart-app/test/glade-plants.test.js`, `glade-roots.test.js`, `glade-seeds.test.js`, `glade-state.test.js`, `glade-step.test.js`, `glade-scenarios.test.js`, `cobeart-app/test/helpers/glade-sim.js`
- **Scope:** GM37. In `stepDue`, just before its engine step, a plant draws once for the time it is owed: at most `demand(plant, species, owed)` of `engine/plant.mjs`, through `drawRoots`. The per-step passes of `draw` go, and with them `held` and every pool field nothing reads any more. `supplyOf` still reads the ground after the draw. Water in the plants' hands is then only their store. `owed` stays, as rendering reads it.
- **Must pass:** `npm test`; fitness; both books exact after every step; equal seeds give equal glades; a plant alone on wet ground takes the same water over 10 s as at the base commit (1%); for seeds 1 to 3 in both presets, plants, leaf area and the time to a tenth of the area after the lift within 10% of the base commit, listed as a table; the mean step with `root_reach_mm` 400 and `root_cost_power` 1 at least 25% faster than the base commit, in alternating runs.

### 3.3 A gate for settled plants (Sonnet, wave 2)

- **Owns:** `engine/plant.mjs`, `engine/light.mjs`, `sim/plants.mjs`, `dev/step-bench.mjs`, `cobeart-app/test/glade-engine-plant.test.js`, `glade-light.test.js`, `glade-plants.test.js`, `glade-scenarios.test.js`, `glade-step.test.js`, `glade-roots.test.js`, `glade-seeds.test.js`
- **Uses:** 3.1 (what a skipped plant must still write), 3.2
- **Scope:** GM38. At each of its turns a plant first takes a quick check and skips the full decision while all of this holds:
  - settled: its last full decision built, lost and paid nothing, its blades are grown (`settled`) and no leaf wilts or fades (not `restless`);
  - saturated: its energy store is at least 95% full, and the ground can supply what its leaves need;
  - unchanged light: the mean shade above the points of its leaves, and that above its projects, are each within 0.03 leaf area index of what they were at that decision. Better light counts as a change too. The reference stays that of the last full decision, so slow drift adds up;
  - the same species object and plant size.
  A skipped turn still drinks, books the water its leaves use and the upkeep, which the leaves make again, and moves the plant's clock on. A ripe seed is still tried in `sow`.
- **Why these limits** (measured by counting, every plant still deciding; share of turns skipped, and in brackets how many of those would have built, lost or paid something):

  | light tolerance | 15 to 20 s | 20 to 25 s | 25 to 30 s | after the lift, to 55 s |
  |---|---|---|---|---|
  | 0.003 | 1% (0.8%) | 10% (0.4%) | 30% (0.3%) | 78% (0.1%) |
  | 0.03 | 6% (2.1%) | 21% (1.3%) | 44% (0.7%) | 84% (0.2%) |
  | 0.3 | 8% (3.0%) | 25% (1.8%) | 48% (1.0%) | 86% (0.2%) |

  Walking: below 1% at every tolerance, as plants there are hardly ever settled and saturated at once.
- **Must pass:** `npm test`; fitness; both books exact after every step, also with live slider and preset changes; equal seeds give equal glades; a settled plant whose water stops, or whose shade changes by more than the tolerance either way, takes a full decision on its very next turn; a new species object or plant size does too; its leaves age and are posed as if it had decided; water used by a full standing glade over 30 s within 3% of the base commit; for seeds 1 to 3 in both presets plants, leaf area and the time to a tenth of the area after the lift within 5% of the base commit; share of turns skipped listed per 5 s and near the table above; mean step at 27 to 30 s and in the 10 s after the lift faster than the base commit in alternating runs, and at most 2% slower in walking.

### 3.4 Less garbage in the engine (Sonnet, wave 3)

- **Owns:** `engine/plant.mjs`, `engine/projects.mjs`, `engine/string.mjs`, `engine/species.mjs`, `engine/economy.mjs`, `engine/pose.mjs`, `engine/roots.mjs`, `engine/seeds.mjs`, `engine/slots.mjs`, `species/grass.mjs`, and their tests `glade-engine-*.test.js`, `glade-economy.test.js`, `glade-species-grass.test.js`
- **Measured** (15 to 25 s, sampled): about 3.0 MB per step standing, 3.3 MB walking; collecting it takes 0.6 and 0.4 ms per step. About half comes from rebuilding a plant's lists when one leaf comes or goes: `sort` and `indexPlant`/`indexLeaves` 27%, `indexShoots` 7%, `removeFaded`, `removeSymbols`, `rewrite`, `buildOrgans` 14%. In walking 20% is charged to an iterator's `next`.
- **Scope:** change a plant's lists in place where a leaf or shoot is added, ends or goes, keep `youngest` sorted without sorting, and reuse the small objects of a decision. One change at a time; one that brings no measurable gain is dropped, and no change may make the code hard to follow for a gain under 0.05 ms.
- **Must pass:** `npm test`; fitness; bit-identical glades against the base commit (all stocks, strings, poses, light map, random state) for 2 seeds, both presets, 30 s and 15 s after the lift, also with live slider and preset changes; a test that compares the derived lists with a rebuild from the string after every step of whole lives; garbage per step at least halved at 15 to 25 s in both presets; mean step not slower anywhere, in alternating runs.

### 3.5 Fewer passes over the ground and the pool (Sonnet, wave 3)

- **Owns:** `sim/field.mjs`, `sim/plants.mjs`, `sim/state.mjs`, `sim/step.mjs`, `cobeart-app/test/glade-field.test.js`, `glade-plants.test.js`, `glade-state.test.js`, `glade-step.test.js`
- **Measured:** the ground takes 0.40 ms per step, `spill` 0.29 of it, which scans all 14,400 cells in each of its 3 substeps; `removeGone` takes 0.19 ms in walking; the objects of `stepDue` are 4% of the garbage.
- **Scope:** find the excess of the next substep while applying the flows of the last; one pass instead of two in `relax`; move only what follows a gone plant; reuse the objects of `stepDue`. Same rules as 3.4 for what is worth keeping.
- **Must pass:** `npm test`; fitness; bit-identical glades as for 3.4; the water balance of `diffuse` and `spill` exact as before; `spill` equals its old version on random grids, with the wet area at an edge, a corner, in two places and nowhere; mean time of the ground at least 25% lower, or a report that shows why not.

- **Carried over from Phase 2:** splitting `sim/plants.mjs` (done at the gate: `sim/seeding.mjs`); a seed already paid into while both `seed_store` and `seed_worth` were raised may stay too dear for good once they return (derived, not run).

## Phase 4: Tuning with the user (deferred to the arena)

**Deferred by the user (2026-12-26):** more implementation comes first, and behaviour and emergence are best judged in the arena. The presets keep their current values until then.

**Base:** `main` after the merge of Phase 3; its last change to code is `f493efa`. In the app window a full standing glade runs at about 228 fps on the NVIDIA card, with the main thread idle 73% of the time.

**From the gate of Phase 3, about resting plants (GM38):** they grow like plants that always decide, checked over 30,000 random slider settings. Their water for photosynthesis is an estimate: within 1% at the presets, but in up to 2% of random settings 10 to 25% too high, and more with `photo_share` near 1 and very low `leaf_water`. If the ground dries oddly fast after such a change, look there (`remember` in `engine/rest.mjs`). About 0.35% of the plants of a full standing glade never rest, which only costs time.

The orchestrator and the user tune both presets live. No WPs are planned; code changes that come up go to fresh agents.

- **To judge:** size and fullness, how fast grass appears behind a walking foot, how quickly standing grass spreads and whether patches are wanted (automatic rate and seed range), lingering after the lift, wilting and dropping.
- **Then:** the tuned values become the presets, the scenario tests get their numbers, and `BRIEF.md` and `CLAUDE.md` describe the finished model.

## Deferred (not in this roadmap)

- **From the structure review of Phase 3:** the rest gate now has a module of its own, `engine/rest.mjs`, with the shared prices and needs in `engine/needs.mjs` (done 2026-12-26, growth bit-identical). Still open: `sim/rng.mjs` belongs beside the engine, which imports it. `GrassField` splits into wind and leaf records if hand wind or a second species comes.
- **From the optimization review of Phase 3:** `spill` over the span of wet cells per row instead of their box, 1 to 2% of a frame, about 15 lines.

- **A seeding burst at each footfall** (the user, 2026-12-24; dropped for now). The tracked foot crossing a low height would plant a dense patch, so that walking leaves a light path of patches with some weight to each step. It needs a much lower automatic rate in walking, or the even trail hides the patches.
- **Music shapes the light** (the user, 2026-12-24): aspects of the music could turn the constant light into one that differs across the arena.
- **A flowering species,** the first with competing organ types and an organ that changes shape as it opens and withers. The engine knows one organ type, strips a shoot without living leaves, and lets a rule return one offer; all three must change. Turn `GLSL_WIND` into a function once a second organ shader exists.
- **Painted textures** from the user (GE19). Not to be raised before early January 2027.
- **On-site tuning** of both presets in the arena (Phase 4 above), with `foot_role`, `R`, `water_input`, size and spacing.
- **Carried over:** wind gust tuning and hand-driven wind; the wind clock's loss of precision over long runs; both feet, audio, an ellipsoid foot field, automatic preset switching.

## Outcomes

One subsection per phase: commit ids, test results, decisions, lessons, and the next phase's base commit.

### Phase 1 (done, 2026-12-24)

- Commits `42921d7` to `db261d7` (code) on `main`, from `bdb1beb`: 1.1 to 1.5 and the gate fixes. 280 tests, 243 pytest tests and flake8 pass, fitness 0 violations.
- **1.4 against the targets, means of 3 seeds:** standing 3247 plants, r90 2923 mm, lone 15.4, crowded 12.3; walking 677 plants, r90 1304 mm, lone 15.4, crowded 11.9.
- **Speed:** after 1.4 a step took 4.93 to 5.14 ms on average (7 bench runs, limit 5). After the optimization review: 4.04 to 4.20 ms (4 runs), worst 6.4 to 8.1 ms (limit 10). About 0.8 ms is left for Phase 2.
- **Late births:** lone plants stop completely. In a crowd 1 to 6 of about 90 plants still build leaves in the last quarter of 50 s while the mean area stays within 4%; the simulation does the same. The suite checks the area.
- **Stems:** plants now have 12 to 18 thin stems (6 to 9 before), and two thirds of them stand within 5 mm of another. `crown_spacing_mm` 12 brings that to 16%. For the user's look and Phase 4.
- **1.5, light view:** 600 columns match `groundLight` within 0.56 grey levels, and a mirrored or transposed map would be off by 242. Blade points outside the arena count in its edge columns, so grass at the edge darkens the outermost columns.
- **Gate, stage A (correctness), one round:** no defect. 382 random runs with live slider and preset changes kept both books and the light map exact. Hardening accepted: 18 deliberate breaks passed the suite unnoticed; new tests now catch each of them. Fixer: orchestrator's choice Opus, `jev_fix_model.py` Opus (substance 0.47, reach 0.81, hidden 0.13); first attempt accepted.
- **Gate, stage B (structure), one pass:** no bug. Taken: `plant.mjs` (829 lines) split into `slots.mjs`, `projects.mjs` and `plant.mjs` (613), knowledge kept twice merged, four names clarified. A fingerprint of four runs (stocks, prices, projects, poses, light map, plant page) is identical before and after. Step mean 4.94 against 4.90 ms, 6 alternating runs each. Two items went to 2.1, one to 2.2. Fixer: orchestrator's choice Sonnet, `jev_fix_model.py` Opus (substance 0.14, reach 0.98, hidden 0.56); Sonnet used, first attempt accepted.
- **Gate, stage C (optimization), one pass:** no bug. Taken: the light map holds the shade above each level instead of the area per cell, the exponential comes from tables, blades are read where they lie packed, the discount is computed once per delay, shoots at rest take a short path in `poseLeaves` (`packLeaves` 2.64 to 2.00 ms per frame). Rounding of light changes, growth does not: over 3 seeds in both presets all plant strings, counts and areas are equal. 38 deliberate breaks are each caught. Fixer: orchestrator's choice Opus, `jev_fix_model.py` Opus (substance 0.20, reach 0.94, hidden 0.29); first attempt accepted.
- **Gate, stage D (final correctness), one pass:** one low defect: energy recovered from a lost leaf or project went past `energy_cap` (20.16 of 20 at the defaults, 23.3 with `recover_share` 1), against GM5. Now what does not fit is lost, and a `seed_store` above `energy_cap` is rejected. Test gaps closed for 9 more deliberate breaks; a test that called no project code now does. Fixer: orchestrator's choice Sonnet, `jev_fix_model.py` Opus (substance 0.04, reach 0.92, hidden 0.08); first attempt accepted. The brief's limit of 2% change in growth was exceeded for single walking seeds at 10 s (at most 2.7% in the 3 seeds, 4.2% in 8) and accepted, since the Phase 1 targets still hold.
- **Final numbers after the gate, 3 seeds:** standing 3238 plants, r90 2923 mm, lone 15.7, crowded 12.3; walking 678 plants, r90 1311 mm, lone 14.9, crowded 12.0, one plant left 20 s after the lift. All within 10% of the targets.
- **Browser, RTX 4070, headless Chromium at 1000 x 1000:** 60 fps with 3,350 to 3,600 plants (74,000 to 79,000 leaves), slowest frame 16.8 ms, script 8.2 ms per frame, GPU 4.2 ms. The water and light views cost the same within 0.4 ms. 
- **The user's look, in the app:** approved, "visually it looks great"; tuning comes later. The frame rate hovers around 45 fps in a full standing meadow. Still fine for the user, who wants optimizations looked at later. Not investigated: the difference to the 60 fps above (window size and pixel ratio, Electron, or load on the machine).
- **Reserve if Phase 2 needs time** (the user decides): 4 engine steps per plant and second instead of 6 saves 0.64 ms, with 1% fewer leaves, slower reactions and probably a slower die-off; plants with nothing worth paying valuing their projects every second step saves 0.18 ms; a larger young generation of the garbage collector (`--max-semi-space-size=64`, in Electron through `js-flags`, untested there) saved about 0.3 ms in 2 pairs of runs. `spill` in `sim/field.mjs` scans the whole grid in every substep, an estimated 0.27 ms.
- **Limits known (`absorb_max` is `root_uptake` times the units since Phase 2):** `extinction` 0, `absorb_max` 3 and `leaf_water` 0.001 together let plants grow to about 290 full-size leaves and a step take 223 ms; there is no maximum size by design. `bladePoints` gives 25 to 54% too little area for shoots splayed above 0.8 rad; grass splays at most 0.28.

### Phase 2 (done, 2026-12-25)

- Merged from `gm-2-roots-seeds` (from `4b06ceb`, code up to `2fcc3e4`). The user agreed to the merge without a look in the app and will test separately; problems come up in a new session.
- **Base of Phase 3:** the head of `main` after the commit that closes Phase 2.

- **2.1** `becc303`, 295 tests. Means of 3 seeds: standing 1248 / 2395 / 3228 plants, lone 17.1, crowded 11.6; walking 590 / 713 plants, lone 15.1, crowded 11.5, a tenth after 8 s. All within 7% of the corrected targets. Mean step 4.07 ms, worst 6.2 ms; with `root_reach_mm` at its maximum of 400 the mean is 5.7 ms.
  - The worker reported the standing crowd as 11% too small. The cause was the target, taken without the blade geometry of 1.1.
  - GM29: leaves dropped in one step share the room in the store, in shoot order.
- **2.2** `4d81f56`, 312 tests. Means of 3 seeds: standing 875 / 2561 / 3504 plants, leaf area 4078 / 22403 / 36367, crowded 10.9 (6 seeds: 11.1), a tenth of the area 64 s after the lift; walking 650 / 718 plants, area 6807 / 7632, crowded 11.2, a tenth after 8 s. Lone plants whose seeds leave: 12.7 and 14.6. All within 10% of the corrected targets. About 2,780 of the 3,500 standing plants come from plants' seeds.
  - Mean step 4.88 to 5.02 ms (3 runs), worst 6.7 to 9.0 ms: at the limit of 5. The glade holds 9% more plants and 8% more leaves than after 2.1; sowing itself takes 0.14 ms.
  - Accepted as the worker chose: a seed is tried in the same decision that finishes it (the reference waits one); `seed_worth` 0 also holds back ripe seeds; the draws of a try come from the glade's random stream. With `seed_worth` 0 the glade equals that of 2.1 exactly.
  - Lone standing plants settle at 2 or 3 root units, so at about 12 or 16.5 leaves, depending on the seed; the reference does the same.
- **2.3** `6a24e2a`, 316 tests. A seed finished on the plant page leaves the scene, so `seed_range_mm` does nothing there. Walking plants pay a seed within a step or two, so its line mostly reads "none".
- **Gate, stage A (correctness), one round:** no defect in 387 random runs (621,000 steps) with live slider and preset changes; both books, slots, cell lists, spacing and light map exact. Hardening taken: an unpaid root or seed kept the cost of a slider value long gone, for the plant's life (433 of 825 plants after 2 s of `seed_store` 15); four wrong versions of the drinking code passed the suite. Fixer: orchestrator's choice Sonnet, `jev_fix_model.py` Opus (substance 0.02, reach 0.86, hidden 0.05); Sonnet used, first attempt accepted. Commits `b512321`, `5d572f2`, 320 tests.
- **Gate, stage B (structure), one pass:** well built, nothing to restructure. Taken: the helpers for a project of the plant itself moved from `roots.mjs` to `slots.mjs`, a readout state that could never show removed, the book check of the engine tests stated once and with water, the seed's slot in the slot check. Fixer: orchestrator's choice Sonnet, `jev_fix_model.py` Opus (substance 0.04, reach 0.98, hidden 0.47); Sonnet used, first attempt accepted; 10 s glades identical before and after, 321 tests.
  - Accepted as it is: when two shoots drop a leaf in one step, the room for the second does not count what a part-paid project at the first one's place gave back. The books stay exact.
  - Left for later: `sim/plants.mjs` (548 lines) holds drinking and stepping, and seeding. The second half could become `sim/seeding.mjs` once the optimization of that file is done.
- **Gate, stage C (optimization), one pass:** the phase had made a step 1.0 ms slower (3.9 to 4.9 ms), mostly because more and smaller plants lose and grow leaves, and each such event rebuilt the plant's whole index and pose. Now only what changed is brought up to date (`refreshHealth`, `indexLeaves`, the short path of `removeFaded`), and spawning takes an exponential only for the rare low draws. Reviewer, 6 pairs: 4.92 to 4.43 ms, 22% less garbage, results bit-identical. Fixer, 3 pairs: 4.81/4.99/4.98 to 4.42/4.40/4.40 ms; integrated 4.55 and 4.68 ms, worst 8.0. Two new tests compare pose and index with a rebuild after every step of whole lives (323 tests).
  - The glade is slowest at 20 to 25 s, while it fills in, not at 27 to 30 s: 5.3 ms before, 4.7 to 4.95 ms now. `step-bench.mjs` prints this stretch too.
  - Fixer: orchestrator's choice Sonnet, `jev_fix_model.py` Opus (substance 0.05, reach 0.94, hidden 0.25); Sonnet used, first attempt accepted.
  - Accepted: no test covers the flag `index.appended`. It keeps the order in which a plant pays its projects, which only moves the last digits of sums.
  - In reserve, bit-identical: one pass instead of two in `relax` of `sim/field.mjs` (0.04 ms), naming instead of spreading `supplyOf` in `stepDue` (unproven). Largest remaining parts: reading the light map (`fillOwn`, 0.6 ms), the ground (0.4 ms), garbage collection (0.3 ms). Tried without gain or not worth it: keeping the spacing index across steps, mirroring ripe seeds, fewer divisions in `litPoint`.
- **Gate, stage D (final correctness), one pass:** no defect in the running code. 73 random glades with live changes of values and presets (up to 37,870 plants) and 360 single lives kept both books, all derived data, slots, light map and cells exact; 13 of 14 deliberate breaks were caught, the last changes nothing. Taken: two tests that checked less than they said (`efc4806`, `2fcc3e4`). Fixer: orchestrator's choice Sonnet, `jev_fix_model.py` undecided (substance 0.01, reach 0.64, hidden 0.17); Sonnet used, first attempt accepted.
- **Phase gate:** 323 tests, 243 pytest tests, 16 fitness rule tests and flake8 pass, fitness 0 violations.
- **Browser, RTX 4070, headless Chromium without a frame limit:** 261 to 274 fps by the readout with 3,840 to 4,120 plants (71,600 to 76,300 leaves), at 1053 x 1050 up to 2112 x 2100 pixels; script 3.7 ms per frame on average, 7 ms in frames with a step, GPU 1.3 to 2.0 ms. World and plant page run without console errors.

### Phase 3 (done, 2026-12-25)

**Measured, standing preset, foot still.** Check `/sys/class/power_supply/AC0/online` before quoting speed: on battery the same bench is slower.
- Step in Node (`step-bench.mjs`, 27 to 30 s): 4.47 and 4.66 ms on mains, 5.05 to 5.57 ms on battery. At 60 steps per s that is about 28% of the one thread that also draws.
- Growth with size (battery and mains mixed, so only the trend counts): 1.6 to 2.7 us per plant and step from 10 s on, so cost is about linear in plants. Packing the leaves for one frame: 2.1 ms at 67,000 leaves, 4.3 MB uploaded.
- Largest parts by self time, 20 to 30 s, under the profiler: reading light 0.8 ms, garbage collection 0.7, `spill` 0.4, valuing projects 0.3, updating blades 0.3, `bladePoints` 0.3.
- **Decisions that change nothing** (no organ built or lost, nothing paid): 0.6% at 5 to 10 s, 7% at 10 to 15 s, 46% at 20 to 25 s, 69% at 27 to 30 s.
- Variants, ms per step at 27 to 30 s against 4.8 to 4.9 for the defaults in the same run: `h` 100: 3.9; `candidates` 1: 3.8; `root_reach_mm` 400: 6.4, with `root_cost_power` 1: 10.6; `dt` 1/30: 9.7 per step, so the same per second.
- **App window, 2100 x 2100, about 3,800 plants:** 171 fps on mains (script 5.1 ms per frame, GPU 1.9 ms), 59 to 60 fps on battery (13 ms, GPU 6 ms). The user saw about 85 fps, power state unknown.
- **The largest cost is preparing the drawing, not the simulation:** in the app window on mains `poseLeaves` takes 41% of the thread, `packLeaves` 7%, `bufferData` 6%. Every leaf record is rewritten and uploaded in every frame.
- **How much repeats:** leaves in shoots where only the age moves: 14% at 5 to 10 s, 53% at 20 to 25 s, 71% at 27 to 30 s (standing), 13 to 14% walking. Decisions that find exactly the light of the last one on their own leaves: 0 / 10 / 34% in the same stretches, 4 to 7% walking, so skipping only exact repeats saves little.
- The user (2026-12-25): no target figure. Optimize as far as it goes by avoiding needless work, as the local light map does (GM8). Fewer polygons or simpler computation stay a later resort.
- **3.2** `b87948d`, `8563b6f`, 327 tests. Means of 3 seeds against the base: plants and leaf area within 2.5% in both presets, a tenth of the area after 63.4 s (63.6) standing and 7.8 s (7.9) walking, worst single seed 4.7% (taken before the fix below). A step at the default roots 4.3 against 4.7 ms, with `root_reach_mm` 400 and `root_cost_power` 1 6.5 against 10.4 ms (the worker's runs, on a shared machine).
  - The brief had the supply read after the drink, as before. With a whole interval drunk at once that hid most of scarce ground, and wide roots lost their advantage (size ratio 1.11, test needs 1.2). It is now read before the drink. Fixer: orchestrator's choice Sonnet, `jev_fix_model.py` Opus (substance 0.00, reach 0.95, hidden 0.18); Sonnet used, first attempt accepted.
  - On scarce ground the order of turns decides who drinks, not age. `BRIEF.md` ("Drinking") still describes the two passes; to be updated at the phase end.
- **3.1** `24fa52a`, 334 tests with 3.2. Records of 28 floats in groups by turn, written and uploaded only in their plant's turn; the shader derives age, sheath, lean, health, fade and the enclosing sheaths. Against the old pose, captured from the real shader over 23,062 leaf poses: at most 0.0009 mm apart. Screenshots differ in at most 0.002% of pixels.
  - The design changed twice for exactness: a straight blend of sheath lengths would be off by up to 9.8 mm, so the shader follows the growth curve, and a leaf keeps up to three enclosing sheaths.
  - Uploaded per frame with one step: 0.76 MB instead of 4.29. The worker's factor for packing plus upload is about 3 in the running world, below the 4 asked for; accepted, since the app window shows the gain.
  - 15 deliberate breaks are caught. The leaf count of the readout includes leaves about to be born.
- **App window, full standing glade, charger, 2100 x 2100, one run each:**

  | | fps | script per frame | thread idle | GPU |
  |---|---|---|---|---|
  | before | 171 | 5.1 ms | 7% | 1.9 ms |
  | with 3.2 | 167 | 5.0 ms | 10% | 1.9 ms |
  | with 3.2 and 3.1 | 229 | 1.5 ms | 58% | 1.9 ms |

  The screen shows at most 240 frames per second, so from here on the idle share says more than the frame rate. At a capped frame rate the CPU seems to lower its clock, which hides savings (inferred by the worker of 3.1).
- To look into at the gate: the warning "dropped N ms of simulation time" appears once per run in the browser, before and after 3.1.
- **3.3** `2d7a034`, 346 tests. Against its base, 3 seeds: plants within 0.7%, leaf area 0.3%, a tenth of the area 0.4%, worst single seed 1.7%; water used by a full glade within 0.6%. Turns rested, standing, per 5 s from 10 s on: 1, 6, 21, 42%, after the lift 61 to 93%; circling walk below 1%.
  - A step at 27 to 30 s 3.5 against 4.2 ms, in the 10 s after the lift 2.6 against 3.6; no clear change at 20 to 25 s, none in walking. App window: thread idle 66% (58% before it), script 1.2 ms per frame, 229 fps, at the screen's limit.
  - Two conditions beyond the plan: no rest where the leaves could not make the upkeep, and the extinction must be the same. 22 deliberate breaks are caught. Four older tests now force a full decision.
  - Accepted: the photosynthesis water of a resting plant is an estimate, about 1% too high. The light is compared as a mean over the leaves, within 0.03 of leaf area index, so about 3% of resting plants would act in a full decision, mostly by dropping one leaf.
- **3.5** `6387743`. Walking step 3.25 to 2.88 ms, most of it from moving dead plants out in runs; standing 3.76 to 3.66. The ground is 25% faster in walking but only 13% in standing (accepted): three quarters of a full standing glade is above the cap, so there is little to skip.
- **3.4** `8257238`. Garbage per step standing 3.0 to 1.4 MB, walking 3.3 to 1.8 (without 3.5, which takes out another 0.8). Step 2 to 10% faster.
- **3.4 and 3.5 together:** 352 npm tests, 243 Python tests, flake8 and fitness clean. Bit-identical to `357400e` in 8 runs of 45 s, except that `plants.cells` is no longer padded with empty entries for plants that have not looked up their cells yet. Nothing reads its length.

**The whole phase against its start** (`05f2ff7`; ms per step, charger, same script, 3 alternating pairs):

| | before | after |
|---|---|---|
| standing 20 to 25 s | 5.1 | 4.2 |
| standing 27 to 30 s | 4.9 | 3.4 |
| standing, 10 s after the lift | 3.9 | 2.5 |
| walking 15 to 25 s | 3.7 | 2.4 |

App window, full standing glade: 171 to 229 fps (screen limit 240), script per frame 5.1 to 1.2 ms, thread idle 7 to 66%.

**Gate review**
- **A, round 1:** one defect, in 3.3: a plant that settled on scarce water kept resting when the water came back, and could stay a seedling for good (about 1% of the plants in a walking glade whose foot first hovered). A resting plant now also compares its water price and the gain of one more root, each within 2%, either way. No change in speed or in turns rested while standing. One small item, in 3.1: an emptied leaf group no longer uploads its old buffer. Fixer: own choice Sonnet, script said Opus (reach 0.82), Sonnet used, right at the first try.
- **A, round 2:** no defect. Real shaders of both versions agree within 0.012 mm over 98,000 leaf samples. Walking has about 3% more plants with 2 to 3% fewer leaves each than before the phase, standing is equal. Three test gaps closed (27 deliberate breaks, 4 had passed). Fixer: own choice Sonnet, script `judge`, Sonnet used, right at the first try.
- **B, structure:** well built, no bug. All eight proposals taken: `sim/seeding.mjs` and `engine/plant-index.mjs` cut out, one home for the turn rule, `packLeaves` now `writePlantTable`, small tidying. Fixer: own choice Sonnet, script said Opus (reach 0.99), Sonnet used, as every step can be checked bit for bit.
- **C, optimization:** taken: resting plants keep their leaf records; their light is read only when a tile near them changed; the seed index is kept between steps; wind and sync skip what is settled; only the used rows of the plant table are uploaded; two pieces of 3.1 and 3.4 that saved nothing are gone. Work per frame in a full standing glade 1.89 to 1.23 ms (script without graphics card), growing 6% less, walking the same. App window: thread idle 66 to 73%, script 1.2 to 1.0 ms per frame. Growth bit-identical in 8 runs, 0 of 65 million pixels differ. 376 npm tests.
  - Fixers: the five changes to records, light and wind, own choice Opus, script Opus, Opus used; seed index and sort, own choice Sonnet, script Opus (reach 0.87), Sonnet used. Both right at the first try.
- **D** runs in rounds until clean instead of once (the user, as C became so large): first on the diff of C alone, then on the whole phase.
- **D, round 1** (diff of C alone): no defect in 21 random runs of old against new.
- **D, round 2** (whole phase): two defects in 3.3, neither visible at the presets. A plant could settle on the energy price of a store still filling and stay too small (standing with `energy_value_min` 0.01: 7.8 against 11.5 leaves); the resting plant now also compares its energy price. One deeply shaded leaf could make a resting plant use too much water; now capped. The fixer of round A1 had listed the energy price as unwatched and the orchestrator had not followed it up: every "not watched" in a report needs a decision. Fixer: own choice Opus, script `judge`, Opus used, right at the first try, with a list of every input of the decision.
- **D, round 3** (whole phase): no defect; the gate ends here. Two notes, accepted: the mean over the leaves can hide one leaf that a full decision would drop (2.4% of resting turns, no effect on totals), and between two decisions the drawn lean and sheath height can be off by up to 1.3 degrees and 4 mm for part of a sixth of a second.
- **Growth against the start of the phase:** standing within 1% (8 seeds). A walking glade dies off about 0.1 s later (half gone 6.4 against 6.3 s after the lift), from drinking per turn (GM37).
- **Final gate:** 379 npm tests, 243 Python tests, 16 fitness tests, flake8 and fitness clean. The user waived the look in the app.

**Lessons:** a shortcut must be compared with the full way over random settings, not only at the presets; both defects of round D2 were invisible there. The rest gate missed an input twice, until every input of the decision was listed. Large changes from the optimization stage need correctness rounds of their own.
