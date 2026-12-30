# Glade: project brief

Living document for the Glade world. Update it as decisions are made; record each one under "Decisions".

## Vision

Vegetation grows around a performer's feet. A foot carries a field that waters the floor. Plants sprout where the ground is wet, drink from it, and make their own energy from light, which they spend on leaves, roots and seeds. Walking leaves a short-lived trail of growth that withers once the ground is dry. Standing still saturates the ground, and the growth blooms outward into a glade that keeps widening slowly while the foot stays. The two behaviours are two parameter sets of one model, the `walking` and `standing` presets, switched by the operator (GL 5 grill G35).

## Scope

1. **MVP:**
   - one foot and one abstract species
   - foot field, cell grid, spawning, growth and decay
   - instanced rendering (procedural sprites at first; since GE Phase 3 grass that grows live, leaf by leaf)
   - a debug view of the ground and a live tuning panel
2. **Expansion:** outward growth from saturated ground. Cap overflow (below) should produce it without a separate zone or timer, so it is part of the MVP model. The MVP phase tunes it.
3. **Later:**
   - both feet
   - more species (grass and Virginia stock share the meadow since GF Phase 4)
   - hand-driven wind (a global wind with gusts exists since GG Phase 1)
   - audio reactivity

## Fit with the system

- A world folder, `public/worlds/glade/`. It receives `frame` postMessages only, so it needs no hub or contract changes. It appears in the launcher once it has an `index.html`.
- Input (MVP): one role from `frame.bodies` (x, y, z in mm, arena axes), set by the `foot_role` parameter. A missing role means no input that frame. `audio` messages are ignored in the MVP.
- Arena bounds come from `window.__COBEART_CONFIG__.arena`, never literals.
- Drawing follows the canonical top-down view (D18).
- Home testing: `foot_role` defaults to `right_hand`, the shipped mouse role, so choosing Mouse in the launcher drives the field while a button is held. The wheel sets height: wheel down plants the "foot", wheel up lifts it. The shipped `sources.mouse` changes to `z_initial_mm: 100` and `z_step_mm: 20` (10 notches from contact to nothing with `R` = 300); this alters Splat's mouse behaviour too, which is accepted.

**Live-testing checklist:**
- Set `foot_role` to `left_foot`.
- Calibrate `R` and `water_input` to the marker mount (raw marker z is used, section 1).

## Model

Everything runs on a fixed simulation timestep `dt`, independent of frame arrival (`bridge_framerate`) and display rate (see Runtime). Each step uses the latest known foot position. The step is deterministic, `step(state, foot, params, speciesList, scratch)`: it changes the one state in place (GE47) and draws from seeded RNGs held in the state and its plants, so runs are reproducible and testable.

### 1. Foot field

The foot is a sphere of radius `R` centred on the foot marker. A floor point at horizontal distance `d` from a marker at height `z` gets weight

```
rho = sqrt(d^2 + z^2) / R
f   = (1 - rho^2)^2   for rho < 1, else 0
```

`f` is 1 under the centre and falls to 0 with zero slope at the edge, so the footprint has no visible rim.

- **Height:** raw marker z, with no rest-height parameter. The marker sits about 100 mm up when the foot is flat; `R` = 300 mm still gives about 79% of the peak there. Calibration of `R` and `water_input` absorbs the mount offset.
- **Footprint:** a disk of radius `sqrt(R^2 - z^2)` (about 283 mm at rest), which shrinks and fades as the foot lifts. No contact threshold or hysteresis is needed. A swinging foot leaves a weaker wake, and that is intended: the ground decides whether it is enough to grow anything.
- **Input:** `water_input` is the total input (water/s) of a foot at z = 0. The total at height z is the kernel's exact integral relative to z = 0, `water_input * (1 - z^2/R^2)^3`, so changing `R` or the cell size keeps the water budget, and lifting the foot lowers the total naturally.
- **Distribution and arena edge:** each step's total is spread over the cells inside the grid in proportion to `f` at their centres (normalised by the inside sum), so a foot near a wall gives the same total as anywhere else (GL 2 grill). The boost `full sum / inside sum` is capped at 4 (a foot at a corner), so a foot mostly outside the arena fades out continuously instead of concentrating its whole input in the last few cells inside.
- **Presence:** the foot is absent when its role is missing or its last sighting is older than `foot_timeout_ms`, so a dropped source never leaves a permanent source of water.
- **Speed:** no modulation in the MVP. Time spent over a cell already rewards staying put; a speed multiplier can be added later.
- An ellipsoid (separate horizontal and vertical radii) is the upgrade path if lift-off and footprint size need separate tuning.

### 2. Cell grid

The arena floor is discretised into square cells of size `h` = 50 mm (120 x 120 cells for the 6 m x 6 m arena), in arena axes. The D18 view is applied only when rendering. The grid starts empty.

**Units:**
- A cell stores water **density** (water/m²) in a `Float64Array` (GL 2 grill: conservation precision; the ground view converts to Float32 at upload). A plant draws an absolute amount as `density * cell area`, so `h` is a pure resolution knob.
- The unit is `water`, an amount without a physical meaning. A full-size leaf uses 0.0075 water/s in the standing preset and 0.075 in walking (`leaf_water`). Rescaling it is one multiplication across all water parameters.
- A plant's own energy has another unit, the full-size leaf (section 3), and never enters the ground.

**Stencil:** diffusion and spill use 8 neighbours weighted orthogonal : diagonal = 4 : 1 (2/3 and 1/6, the 9-point stencil whose error is isotropic; GL 2 grill, after measuring that 2 : 1 is not). With 4 neighbours, fronts would grow as diamonds.

**Coefficients and stability:**
- Both coefficients are physical, in mm²/s. Water spreads over roughly `sqrt(4 * D * t)` in t seconds; for example, D = 2,500 mm²/s spreads about 100 mm in one second.
- The per-step factor is `k = D * dt / h^2`. Above `k = 0.3` the 9-point scheme would overshoot (negative water, checkerboard oscillation), so each operator runs `n = ceil(10 * k / 3)` substeps of `dt / n`.
- Tuning `D`, `h` or `dt` therefore keeps the same look and cannot destabilise the field.

Per step, in order:

1. **Deposit:** add the foot's input (section 1) times `dt`, sampled at cell centres.
2. **Diffuse:** a slow always-on diffusion with coefficient `D` smooths the field, so neighbouring cells never jump from full to empty. Fluxes are computed per edge and applied antisymmetrically, so water is conserved.
3. **Spill:** "pressure" diffusion of the excess `max(0, water - water_cap)`, with a fast coefficient `D_spill` much larger than `D`.
   - Excess flows through saturated cells down its own gradient until it reaches cells with room, where it fills them. The saturated region therefore expands at a rate set by the input, with no iteration loop.
   - The cap is soft: cells under a feeding foot sit slightly above it, in proportion to how strongly the foot feeds. This also keeps the saturated core a gradient.
4. **Decay:** the ground half-life, below.
5. **Plant exchange:** see section 3.

**Boundary:** reflecting (no flux). Neither diffusion nor spill crosses the arena edge, so water reaching the edge stays in the grid and backs up along it.

**Ground half-life** (G39): every step, every cell's density is multiplied by `2^(-dt / ground_half_life_s)`, including under the foot. The decayed water leaves the system and is reported with the step's accounting. Walking sets the maximum, 600 s (slow: about 7% per minute); standing sets tens of seconds, which bounds how long a standing glade lingers after the foot leaves and keeps the floor from being "primed" just under `water_spawn_min`.

### 3. Plants

Each plant grows live, organ by organ, from the rules of its species (GE1 to GE50, local archive `implementation/glade/archive/ENGINE_ROADMAP.md`) and by its own economy of water, light and energy (GM1 to GM38, local archive `implementation/glade/archive/METABOLISM_ROADMAP.md`). Two species share the meadow: grass, which has leaves and invisible ears that make its seeds, and Virginia stock, a flowering plant with stems and flowers. Both live by the same rules (GF1 to GF66, local archive `implementation/glade/archive/FLOWERING_ROADMAP.md`) and differ in their values and in what may grow where. They live on the same water and light, and each plant follows the rules of its own species (`pool.kind`, an index into `SPECIES_NAMES`). A plant is a position, an `id` (birth order, which also sets when the plant has its turns), a `seed` that also sets its rotation and size, and a living engine plant: its string of symbols (shoots, leaves, buds, tips), its root units, a store of water and a store of energy.

**Two resources and one condition:**
- **Water** comes from the ground, so from the foot: the performer's only influence. Every living organ and every root unit uses it all the time.
- **Light** falls evenly from straight above and is not stored. A leaf gets what the leaves above it let through, `exp(-extinction * leaf area above)`; `extinction` is one value of the glade, as all species share the light (GF55).
- **Energy** is made by leaves from light (photosynthesis) and pays for new organs, roots and seeds, and for the upkeep of all of them. It is counted in full-size leaves: 1 is what one costs. A seedling starts with a store (`seed_store`, 20 for the grass), which its parent has paid, or which comes from nowhere if it was sown automatically.

**Light map** (`engine/light.mjs`): columns of 25 x 25 mm with 24 layers of 30 mm. Each blade counts as 4 points with the area it shows from above, where the renderer draws it (`engine/blade.mjs`; wind and wilting left out). Areas are whole numbers, so a leaf that goes takes its shade with it exactly. A flower counts as a level disc of the width it is drawn with, also while it opens (GF53). The map notes its changes per tile of 200 mm, so that a resting plant reads its light only when something changed near it.

**One decision** (about 6 per second and plant, staggered by `id`), in this order:
1. **Prices:** the plant compares each store and its inflow with what it needs over `horizon_s`. The scarcer a resource, the more it is worth and the less the plant cares for later yields.
2. **Water:** the roots are served first, then leaves, flowers and stem pieces; if there is not enough for all, in the order of what they are worth for the water they use (GF11, GF27). Photosynthesis costs extra water in standing (`photo_share`), and a leaf skips it when it is not worth that or when the energy store is full (`energy_cap`).
3. **Upkeep** in energy, in a shortage by worth as well.
4. **Starving:** each organ wilts for good by the share it missed, over `wilt_water_s` without any water and `wilt_energy_s` without any energy. A shoot leans as its leaves lose health. The outermost root unit withers in the same way (GF61).
5. **Dropping:** a leaf or flower is dropped when keeping it is worth less than the share of its cost that comes back (`recover_share`, as far as the store can take it), both at the prices of the moment and at usual ones (GF34), mostly because newer leaves shade it. It stops counting at once, then wilts and fades without leaning its shoot. No leaf is protected: the tip of a shoot outlives its leaves (GF60), but is dropped once nothing that could grow from it pays, unless the plant has nothing else alive (GF66).
6. **Projects:** every place that can grow holds one project, such as a next leaf, a side shoot or a flower. When it starts it compares `candidates` positions and keeps the one that adds the most light. A project's return is the discounted future yield of its organ over what is left to pay. Projects with a return above 1 are paid in parts, the best first, each taking at least one phyllochron. A finished one becomes an organ that extends by itself. Two more projects belong to the plant itself, its next root unit and its next seed; they compete for the same energy.

Reproduction is a plant's one goal, and every organ has its worth from it (GF5): the need for one more flower falls as the flowers it has can make the seeds it wishes for, and that wish grows with its leaf area (GF6, GF35). The grass makes its seeds in **ears** (GF57): flowers to the engine, but never drawn or counted (`drawn: false`). They grow in the axils of leaves from `ear_place` on, so the shoot goes on growing (GF59, GF65). The stock also builds stem pieces (GF21 to GF28). A place may offer several options, and the first payment decides between them. A stem piece is worth the leaf or flower that could grow on it, less its upkeep, and is dropped from the end of its stem once nothing on it lives and nothing worth its keep could grow there.

A plant stops growing when no project is worth its price: its own leaves and its neighbours' shade each other, or water is dear. There is no stated maximum size. Grass makes its first ear at about 17 leaves in the median, in standing.

**Roots** (GM14, `engine/roots.mjs`) are not drawn. A plant starts with one unit. Each unit adds uptake (`root_uptake`) and area to draw from: n units reach `root_reach_mm * sqrt(n)`, in mm of ground whatever the plant's drawn size (GM31). Unit n costs `n ^ root_cost_power`, so root systems stay small. Each uses water (`root_water`) and energy (`root_upkeep`). The return of the next unit is the extra water the ground could give it, less its upkeep.

**Seeds** (GM15, `engine/seeds.mjs`): a seed costs all that its seedling will hold, its first leaf, first root and store. A paid seed is ripe and leaves the plant in the same step. Where it lands is in section 4.
A plant pays for seeds while it has open flowers or ears, as fast as they can make them (`seed_rate`), before any new growth, and keeps back only `seed_reserve_s` of its upkeep (GF50).

**Death:** a plant that has lost all its leaves lives on, unseen, as long as it has roots and a tip, keeps its place and grows again when that pays. It dies when its last root unit has withered or nothing is left that could grow (GF61), and is removed once its last organ has faded.

**Drinking** (GM37): once per decision, on the plant's own turn, at the place where it was sown (GE46), for the time since its last one: what its organs and roots need and what fills its store, up to `root_uptake` per unit. The first root unit's share comes from the four nearest cells by bilinear weights, the others' evenly from the cells their roots reach. On scarce ground the plants therefore drink in the order of their turns, not of their age.

The result is deterministic, and both water and energy are booked: after every step, what ground and plants hold has changed by exactly what came in and went out.

**Rest** (GM38): most turns of a full-grown plant would change nothing. After a decision that did nothing, a plant only checks at its next turns whether its store is nearly full, its water came, and its water and energy prices, the gain of one more root, its light, species and size are as that decision found them. While they are, it uses water, makes its upkeep again and ages; otherwise it decides in full on that same turn. A plant rests at any store and pays for its seeds meanwhile.

### 4. Seeds and spawning

Both run after the plant exchange, so a new plant first drinks on the next step. The plants' own seeds come first, then the automatic ones, which are the founders (GM17).

**Plants' seeds** (GM33): at each of its decisions a plant with a ripe seed tries one place, uniform over the disc of radius `seed_range_mm` around it. Seeds are sent out blindly: outside the arena, on ground at or below `water_spawn_min`, too close to another plant or in a cell that cannot pay, the seed is lost with its energy (GF10, GF51). Otherwise the seedling takes root as a plant of its parent's species and holds exactly what its parent paid (GM32). About a quarter of all plants were meant to come from such seeds, the others from automatic ones (GF63). In walking only about 3% of the grass does, which the user accepted: more would push the flowers out.

**Automatic seeds:**

- **Rate:** `lambda` is a density, in spawns per m² per second, so `h` does not change how fast the glade fills. It ramps linearly from 0 at `water_spawn_min` to `lambda_max` at `water_cap`, and stays flat above the cap. The glade's edge therefore shows sparse sprouts thickening towards the core.
- **Per cell:** each cell spawns as a Poisson process with probability `p = 1 - exp(-lambda(rho) * h^2 * dt)` per step, using the cell's own density, with at most one spawn per cell per step. Cells are visited in a fixed order with a seeded PRNG.
- **Position:** uniform random within the cell.
- **Species:** a flowering plant with probability `flower_share`, else grass. The slider sets the automatic seeds only; the species then compete by their own seeds (GF49), and their seeding values are tuned so that the share of flowering plants stays within 5 points of the slider. It counts plants, not area: grass plants are much larger.
- **Spacing:** a candidate within `min_spacing_mm` of another plant (checked through every cell within that distance) is rejected and charges nothing. This gives even, blue-noise spacing; spawning slows by itself as an area fills.
- **Payment:** the candidate's own cell pays the species' `seed_water` (spawning is decided per cell, and validation guarantees a cell at `water_spawn_min` can pay). If the cell cannot pay, it does not spawn. Drinking stays bilinear (section 3).

**Spacing is a seeding rule only** (GG2): it never changes the ground or a plant's need. Sparse plants leave water that floods outward and widens the plantable area; that is part of the emergent design. There is no plant cap (GG3) and there are no growth or death timers (GG4): speed comes from the species' rates.

### Emergent behaviour (expected, to be verified by tuning)

- A walking foot never saturates cells, so it leaves a trail and the glade does not expand.
- A planted foot saturates the ground beneath it, and the spill pushes growth outward. With walking values (thirsty leaves) the glade settles (simulated at z = 100 mm, before GF Phase 5: about 890 plants of grass alone, 90% of them within 1.5 m, after 20 s). With standing values (leaves that need a tenth of the water, a ground half-life) it keeps widening, slowing as it grows (simulated on the 6 x 6 m arena in GF Phase 4: about 2,900 plants of grass alone after 30 s and 3,800 after 60 s, 90% within 2.9 m).
- Leaves turn over: new ones above shade old ones below, which are dropped. Plants in the middle of a glade carry fewer leaves than lone ones.
- Spill reaching the reflecting edge backs up along it and fills inward, giving asymmetric growth near walls and corners.
- After the foot leaves, plants live on the water left in the ground, which their leaves and the half-life drain, then lose their organs, those worth least for their water first. Walking growth is gone within about 20 s, standing growth takes a minute or more. Dense patches run dry sooner than sparse ones, and the glade dies from its rim inward.

## Rendering

**Pipeline:**
- WebGL2, instanced draws of single organs, one instance each. The leaf (`grass_leaf.vat.glb`, `stock_leaf.vat.glb`) and the flower (`stock_flower.vat.glb`) are bakes in `assets/organs/`, vertex animations over the organ's age (format in `dev/vat/vat_format.md`); stem pieces and flower stalks are four-sided tubes made in the vertex shader (GF48). `render/organ/species-look.mjs` names the bakes of each species.
- A leaf is one record of 28 floats: shoot base and axis, azimuth, birth, size, health before and after the last decision, start of its fading, the older sheaths that enclose it, texture variant. It is written only when its plant decides in full (GM36); a resting plant keeps its records, whose births count from its last full decision. A group is uploaded when its plants have their turn. Stem pieces and flowers have records of their own that live as long (`render/organ/part-layout.mjs` describes them and reads them as the shaders do), and a leaf on a stem has a further one of 4 floats for how growing pieces below move it. A plant whose parts only got older keeps its records with older births. The records lie in buffers per species and group of plants that have their turns together (10 at 60 steps per s), with one draw per kind of organ and group; each species has its own renderer, and the stems of all species, which are blended, are drawn last. A small table, of which the used rows are uploaded each frame, holds each plant's position, rotation, size, lean, wind, clock (with the time since its last full decision) and tint, from which the vertex shader ages and moves the leaves between decisions.
- The vertex shader blends two stages of the bake by age, applies wilting by health (the leaf dries, droops and shrivels) and the wind. A shoot leans outward as its leaves lose health. The fragment shader blends the images of the variant from healthy to withered (the stock's leaf turns yellow in between, GF46); transparency cuts the outline. A depth buffer orders the leaves; antialiasing is on.
- A flower passes through a closed bud, opens over `opening_age` and stays open; one that wilts before it opened shrivels closed, an open one hangs and turns beige (GF40, GF44). Its colour starts near that of its plant, pink to orchid, and drifts over `colour_age` to an end colour of its own between lilac and violet (GF43). `petal.png` holds masks for veins, streaks and throat, not colours (GF47). An ear of the grass has no record.
- No stem is drawn thinner than a pixel; what it gains in width it loses in alpha, so that it does not flicker.
- Black background, since an unlit floor is black under projection.

**Mapping:** the arena is stretched to fill the canvas with independent x and y scales, as in Splat. When the projected image covers the arena floor, this is the physically correct mapping, so sizes in mm come out right on the floor; only a monitor with a different aspect ratio shows them squashed. Orientation follows D18. The view is top-down (GG10).

**Size:** the bake is in metres, drawn at `plant_scale` times real size. A full-size leaf has an 80 mm sheath and a 200 mm blade; sheaths grow longer with a shoot's age, so leaves climb.

**Per-plant variation (from the seed, constant for life):**
- size: `plant_scale * (1 +- size_jitter)`
- rotation: 0 to 360 degrees
- sway frequency
- tint, the base colour of its flowers

**Wind** (GG9): a global wind with travelling gusts bends each plant through a damped spring, and stem, leaves and flowers ride on that bend at their own height, so that joints stay closed (GF45; the height of full bend is the species' `bendHeight`); lean and lean velocity belong to the plant, not to its pool slot. `wind_speed_mps`, `wind_direction_deg` and `gust_mps` are parameters shared by both presets (GG13); the other values are constants. `W` switches the wind on and off, faded over 1 s, because the leaves follow the current wind directly and would otherwise snap; off means zero wind, so clumps settle upright and are then left out of the wind step. It is off at start (GG14). The wind blows on through a reset.

**Ground views:** `E` steps through off, water and light. The water view draws the cell grid under the plants, on a colour ramp from 0 to `water_cap` with a separate tint for the overshoot of the soft cap. The light view draws, without the plants (GM20), the share of light that reaches the floor per column of the light map, black for none and near-white for all of it.

**Readout:** a corner line with the plant count, the leaf count, the flower count (without ears), frames per second and GPU ms (where the browser has the timer extension), shown and hidden with the tuning panel.

## Runtime

**Loop:**
- A `requestAnimationFrame` loop accumulates elapsed real time and runs fixed steps of `dt` to consume it, normally one per frame. The glade therefore grows at real-time speed on any display rate.
- Each frame renders the latest state, without interpolation of the ground; the leaves are interpolated between a plant's decisions. The wind steps with the display frame time (capped), not with `dt`: it is visual only and never feeds back into the simulation.
- When more than `max_steps_per_frame` steps are owed (a hidden browser tab, a debugger pause, a genuine stall), the loop runs that many and drops the rest, so the simulation resumes as if no time had passed. Every drop logs a rate-limited warning with the dropped milliseconds, so a real stall is visible and its root cause can be fixed. Electron has background throttling disabled, so in the show setup drops should not occur.

**Frames:** on each `frame` message the world stores the `foot_role` body (if present) with its receipt time (`performance.now()`). The step treats the foot as absent once that sighting is older than `foot_timeout_ms`. The receipt clock answers "is data still arriving here" and is immune to clock offsets between machines.

**Parameters:**
- `params.mjs` holds one metadata definition per parameter: type, range, unit, and whether it is live or structural.
- From it come the frozen defaults and `validateParams(p)`, which throws an error naming the parameter and the fix (for example, `seed_water` larger than ground at `water_spawn_min` can pay at the current `h`).
- **Presets** (G40): `PRESETS = { walking, standing }`, each a complete parameter set; walking is the defaults, standing overrides only what differs, and both share every structural value. The world starts in walking. A switch applies live without a reset and keeps the current `foot_role` (a site setting), `seed`, the wind parameters (GG13) and the structural value `h` (the live grid). Each preset remembers its panel edits until the page reloads (G46): a switch stores the active set under its name and loads the other preset's stored set, or its code values if it was never edited.
- **Live** parameters apply on the next step (rates, coefficients, thresholds, size, wind). `h` is the only **structural** one: it reshapes the grid and therefore resets the glade.

**Tuning panel:** lil-gui, vendored as a single ES module in `vendor/`, built by looping over the parameter metadata (a dropdown for `foot_role`), with the values of each species in a folder of its own (GE45), in groups such as water, energy and light, decisions, and shape (GM23). Structural parameters are marked. The panel is HTML over the canvas: it edits the `params` object, the simulation reads it each step, and the renderer passes visual values to the shaders as uniforms each frame.

**Keys:**

| Key | Action |
|---|---|
| `E` | step through the ground views: off, water, light |
| `T` | toggle the tuning panel and the readout |
| `W` | toggle the wind (off at start) |
| `D` | dump both presets as one JSON object `{ walking, standing }` (the active one as edited, the other as stored) with the active name to the console; the clipboard gets the JSON only. To keep them, the walking set goes into the `PARAMS` defaults and standing into its override list, as the keys that differ from the final walking (G47) |
| `R` | reset: clear the ground and plants, keep the parameters, reseed the RNG from `seed` |
| `1` / `2` | switch to the walking / standing preset (no reset) |

`B` and `M` stay with the host. The mouse layer captures clicks, so press `M` to use the panel and `M` again to paint, as with Splat's GUI.

**Seed:** the `seed` parameter (default 1) is logged at start, so a run with the same input replays identically.

## Parameters

All values are starting guesses, tuned live through the panel (see Runtime). The Start column is the walking preset; standing overrides `water_input` 3000, `ground_half_life_s` 15, `lambda_max` 40 and, for each species, the values in `GRASS_RATES` (`species/grass.mjs`) and `STOCK_RATES` (`species/stock.mjs`).

| Parameter | Role | Start |
|---|---|---|
| `foot_role` | the tracked body (`left_foot` for live testing) | `right_hand` |
| `h` | cell size (mm) | 50 |
| `R` | foot field sphere radius (mm) | 300 |
| `water_input` | total water input of a foot at z = 0 (water/s) | 800 |
| `foot_timeout_ms` | sighting age after which the foot is absent | 200 |
| `ground_half_life_s` | half-life of ground water, everywhere (s); the maximum 600 is slow, about 7% per minute | 600 |
| `water_cap` | soft ground cap (water/m²) | 400 |
| `D` | background diffusion (mm²/s) | 2,500 |
| `D_spill` | excess (spill) diffusion (mm²/s) | 100,000 |
| `water_spawn_min` | spawn threshold (water/m²) | 40 |
| `lambda_max` | rate of automatic seeds at `water_cap` (spawns per m² per second) | 400 |
| `flower_share` | share of the automatic seeds that are flowering plants, 0 to 1; affects new plants only (GF52) | 0.3 |
| `min_spacing_mm` | minimum distance at which a new plant can take root (mm) | 75 |
| `plant_scale` | plant size, 1 is real size | 1 |
| `size_jitter` | per-plant size variation (fraction) | 0.2 |
| `extinction` | how strongly leaves and flowers dim the light below them, for all species | 1 |
| `wind_speed_mps` | wind speed (m/s) | 2 |
| `wind_direction_deg` | direction the wind blows toward, arena axes (0 = +x, 90 = +y) | 30 |
| `gust_mps` | peak extra speed of the gusts (m/s) | 4 |
| `dt` | simulation step (s) | 1/60 |
| `max_steps_per_frame` | catch-up limit before time is dropped | 4 |
| `seed` | RNG seed, used at start and on reset | 1 |
| `grass` | the values of the grass species: water, energy and light, decisions, shape (`GRASS_VALUES` in `species/grass.mjs`) | see there |
| `stock` | the values of the Virginia stock (`STOCK_VALUES` in `species/stock.mjs`) | see there |

## Layout

```
public/worlds/glade/
  BRIEF.md          this document
  index.html        page
  main.mjs          wiring: messages, fixed-step loop, render loop, keys
  params.mjs        parameter metadata, defaults, presets, validation
  panel.mjs         lil-gui panel built from the metadata
  assets/organs/    the bakes of leaves and flowers and their textures
  vendor/           lil-gui (ES module)
  engine/           plants that grow from species rules, their economy, the light map and their leaf records (pure)
  species/          grass and stock: values and rules, and the list of both (pure)
  sim/              ground field, drinking, spawning, state, rng and one simulation step (pure)
  render/           WebGL2 renderer: context, ground views, view matrices, wind, per-plant wind state
  render/organ/     leaf, flower and stem renderers, one set per species, shaders, bake checks and record layout
  dev/              how the leaf bake is made and checked, the plant page and the speed page; runtime code never imports it
test/glade-*.test.js   node --test on the pure modules
```

Tests cover:
- conservation of water and energy, and of the leaf area in the light map
- no flux across the reflecting boundary
- stability under automatic substepping (no negative water at large `D`)
- the same result after changing `h`
- spill front propagation
- the order of turns deciding who drinks under shortage
- the spawn ramp, spacing rejection and seed payment
- light, prices, projects, dropped leaves, starvation and death of single plants, and of plants competing for ground
- ground decay at the half-life
- lean and rotation following a plant through pool compaction
- seeded reproducibility
- parameter validation errors

The renderer is not under CI. It is checked in a real browser with Playwright (mouse input, a screenshot, the console) as part of finishing each change.

## Design sessions

Each part gets its own grill session. Its outcome updates the relevant section above and the decision list below.

| # | Part | Covers | Status |
|---|---|---|---|
| 1 | Foot energy field | falloff shape, `R`, the floor reference height, whether speed modulates input, input power units | done |
| 2 | Ground field | cell size, energy units, cap, diffusion, spill rule and iteration, reflecting boundary | done |
| 3 | Plant lifecycle | phases, uptake, maintenance, decline, revival, death, allocation | done |
| 4 | Spawning | rate curve, threshold, density cap, placement within cells | done |
| 5 | Rendering | instanced pipeline, placeholder look, mapping `(frame, direction)` to visuals, death visuals, debug heatmap, D18 mapping | done |
| 6 | Runtime and tooling | fixed-step loop, frame handling, parameter module and tuning panel, tests, mouse testing workflow | done |

All sessions are done. Next: an implementation plan.

## Open questions

- Target plant count and frame time on the show machine (left to tuning).
- Ellipsoid foot field, if lift-off and footprint size need separate tuning.
- A dwell-dependent automatic switch between the walking and standing presets.
- Later extensions: both feet, more species, hand-driven wind, audio.

## Decisions

- Raw WebGL2 with instancing from the start, for foliage density.
- Energy model instead of foot-contact detection and a dwell zone.
- Cap overflow (spill) drives expansion; diffusion keeps the field a smooth gradient.
- Reflecting arena boundary: energy is never lost at the edge.
- Simulation on the CPU in typed arrays; rendering on the GPU.
- Parameters are world-local, with a live tuning panel.
- MVP: one foot, one abstract species, no audio.
- Target plant count is left to tuning.
- Session 1 (foot field): sphere, `R` = 300 mm, falloff `(1 - rho^2)^2`, raw marker z, no speed modulation, `input_power` normalised at z = 0, renormalised at the arena edge (since GL 2: analytic total, edge boost capped at 4), foot absent after `foot_timeout_ms`.
- Session 2 (ground field): `h` = 50 mm, cells store density (E/m²), 1 E = one grown plant, 9-point stencil (4 : 1 since the GL 2 grill), physical `D` and `D_spill` with automatic substepping, spill as pressure diffusion of the excess (soft cap), reflecting boundary, no passive decay (a ground half-life since GL 5).
- Session 3 (plant lifecycle): state is only `energy`; constant demand `r` in every stage, stored 1:1 below full, shortfall paid from the plant; oldest-first allocation; `seed_energy` taken from the ground at birth; removal at 0; frame hysteresis `delta`, with the sprite set from the direction of the last frame change (revival needs no rule).
- Session 4 (spawning): `lambda` as a density with a linear ramp from `E_spawn_min` to `E_cap`, at most one spawn per cell per step, uniform position in the cell, `min_spacing_mm` rejection (energy sets real density), `seed_energy` paid by the spawning cell or no spawn (changed from bilinear in the GL 2 grill, so fringe cells next to empty ground can still spawn).
- Session 5 (rendering): stretch-to-fill mapping (D18), top-down art at random rotation, Canvas 2D generated colour atlas (`N_frames` = 30 for now), birth and death handled by frame 0 of the art, per-seed size, rotation and brightness, order-preserving compaction with the oldest on top, black premultiplied depth halos visible only on overlap, `E` toggles the heatmap, the wilt colour jump accepted for the MVP.
- Session 6 (runtime and tooling): fixed-step accumulator with `max_steps_per_frame` = 4 and a logged drop beyond it, no render interpolation, foot sighting on the receipt clock, parameter metadata driving defaults, validation and a vendored lil-gui panel, live versus structural parameters, keys `E` `T` `D` `R`, `seed` = 1, `foot_role` = `right_hand` for home testing with shipped mouse z 100 mm and 20 mm steps, `node --test` on `sim/` plus a Playwright browser check.
- GL 4 grill: the glade is bounded by `input_power / r` for the MVP (a model change is deferred to after live tuning); starting values `input_power` 100, `r` 1/3, `lambda_max` 20, halos 0.5 / 1.3 / 2; `validateParams` caps each diffusion operator at 2,000,000 cell updates per step; Glade's keys are ignored while the focus is in a panel field.
- GL 4 live tuning: `input_power` 800, `r` 2, `lambda_max` 200. No setting gives a slowly widening glade (G29); a growth-model change is proposed as GL Phase 5.
- GL 5 grill: upkeep `r_maintain` and growth `r` split; young and mature plants with `decline_rate`, two allocation passes (upkeep before growth); ground half-life; `walking` and `standing` presets switched with `1`/`2` and the panel, no reset, each preset remembering its edits for the session; `D` dumps both; standing starts at `input_power` 200, `r_maintain` 0.01, `decline_rate` 1, `ground_half_life_s` 15; no `r_maintain <= r` rule.
- GL 5 live tuning: walking unchanged; standing `input_power` 3000, `r_maintain` 0.05 (with `decline_rate` 1, `ground_half_life_s` 15).
- GG grill and live tuning (GG1 to GG20, local archive `implementation/glade/archive/GRASS_ROADMAP.md`): 3D grass replaces the sprites, so session 5's atlas, halos and frame hysteresis (sessions 3 and 5) are gone; growth follows `peak`, health is `energy / peak`, no return below `V_DEAD`; spacing is a seeding rule only, at 100 mm to start.
- GE grills (GE1 to GE50, local archive `implementation/glade/archive/ENGINE_ROADMAP.md`): plants grow live from species rules, leaf by leaf, instead of from one recorded clump; growth and death of a plant follow its own economy of upkeep and reserve, replacing session 3's rules, the `peak` and vitality of GG5 to GG7 and the young and mature rule of GL 5.
- GM brainstorm and grill (GM1 to GM27, local archive `implementation/glade/archive/METABOLISM_ROADMAP.md`): the ground's energy becomes water; plants make their own energy from light and spend it on projects by discounted return, which replaces the weighted draw, the saving up and the full size of `absorb_max / upkeep` of GE. The names in the older entries above (`input_power`, `E_cap`, `E_spawn_min`, `seed_energy`) are today's `water_input`, `water_cap`, `water_spawn_min` and `seed_water`.
- GM Phase 2 grill (GM28 to GM33): root units replace the fixed `absorb_max`; plants pay for seeds of their own, and standing gets a tenth of the automatic ones; six new grass values.
- GF grills (GF1 to GF66, local archive `implementation/glade/archive/FLOWERING_ROADMAP.md`): Virginia stock beside the grass, and one set of rules for both: reproduction as the goal, water by worth, blind seeds, roots that wither, grass ears that are not drawn. At the end the user kept the flowers' height (GF64), a walking trail that fades about 2 s sooner than before, few seeds of the grass's own in walking, and some dead leaves that swing upright when the foot returns to drying grass.
