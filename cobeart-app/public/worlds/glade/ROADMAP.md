# Glade flowering roadmap (GF)

Load the `orchestrate` skill before any implementation work. The user names the phase to run.

**Roadmap ID:** `GF`. Scope: a first flowering species, Virginia stock, that lives by the economy of the grass and shares the meadow with it. It is the template for flowering species, as the grass is for the others. Decisions are numbered `GF1`, `GF2` and so on.

**Status (2026-12-26):** written, nothing built. Next: Phase 1. Its base is `main` at `e2c8864` or later; the last change to code is `0ebed6a`.

**Sources:**
- `BRIEF.md` in this folder is the source of truth for behaviour.
- **Photo of the plant:** `/home/david-james/Downloads/IMG_20230430_112222.jpg`, taken on the coast of southern Albania. Most likely *Malcolmia maritima*; the lookalike *M. flexuosa* cannot be excluded without ripe pods, which makes no difference here.
- **One-plant simulation:** `/home/david-james/Desktop/CoBeART/implementation/glade/flowering_simulation/one_plant.mjs` (local, gitignored, so read it by absolute path from a worktree). Throwaway: no water, no neighbours, no geometry. `run('derived')` holds the formulas behind GF5 to GF7.
- **Completed roadmaps**, local, in `implementation/glade/archive/`: `METABOLISM_ROADMAP.md` (`GM`, the economy; its Phase 4, tuning, waits for the arena), `ENGINE_ROADMAP.md` (`GE`), `GRASS_ROADMAP.md` (`GG`), `PLANTS_ROADMAP.md` (`GP`), `GLADE_ROADMAP.md` (`GL`). Quote what a brief needs.

## The idea

A plant has one goal: to reproduce. Open flowers meet that need, so energy is worth what it can buy in flowers and seeds, and leaves are worth the energy they will make for them. A seedling therefore grows first, then blooms once its next leaf pays less than a flower. It stops when it carries enough flowers for its size, or when their upkeep takes all it earns. Nothing states a time, a size or a number of flowers.

## Project facts

- **Worktree base:** `.claude/settings.local.json` sets `worktree.baseRef: "head"`. An agent's worktree starts from the HEAD of the folder the orchestrator's shell is in.
- **Ports:** `3000 + 100 * phase + wp`; 3000 is the orchestrator's. Start a hub with `PORT=<port> node server.js` from `cobeart-app/` and stop it by PID.
- **Worktrees:** run `npm ci` in the worktree's `cobeart-app/` before tests or a hub. `dev/out/` is gitignored.
- **Browser checks:** use `playwright-core` from the npx cache with headless Chromium and `--use-angle=gl-egl --ignore-gpu-blocklist`. For speed figures set `__NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia` and check that the GPU name is the RTX 4070; the laptop's default is Intel. Screenshots go under the repo's `.playwright-mcp/`. The user judges looks and frame rate in Electron (`npm start`). Target: Chromium only.
- **Growth fingerprint:** `node /home/david-james/Desktop/CoBeART/implementation/glade/phase3_tools/fingerprint.mjs <glade folder>` hashes 46 runs, 40 of them with random settings. Equal output means equal growth. It imports engine modules by name, so adapt a copy if they move.
- **Speed today:** a step in the full standing glade takes 3.8 to 3.9 ms on average (`node dev/step-bench.mjs`), and about 228 fps in the app window.
- **Files no WP edits:** `ROADMAP.md`, `BRIEF.md`, `CLAUDE.md`.
- **Gate commands**, from the repo root unless noted, each capped with `timeout`:
  - `cd cobeart-app && npm test`
  - `node scripts/fitness.mjs` and `node --test scripts/fitness.test.mjs`
  - For changes to Python: `~/miniconda3/envs/splat-env/bin/python -m pytest` and `-m flake8 cobeart tests`

### Constraints every agent follows

- **Fitness rules:** nothing under `public/worlds/`, including `.md`, may contain a socket client call, the socket library name or a hub namespace path. No literal `3000` in non-test `.js` or `.html` under `public/`.
- **Modules:** ES modules without a bundler. `engine/`, `sim/`, `species/` and `params.mjs` never touch the DOM, `window` or WebGL. Tests are CommonJS files in `cobeart-app/test/` that `import()` the modules. Runtime code never imports from `dev/`.
- **Engine boundary (GE3):** the engine takes and returns plain numbers, objects and typed arrays, and knows neither the renderer nor any species by name.
- **Randomness:** seeded per plant; the same seed and foot path give the same glade.
- **Emergence (GE8, GG3, GG4):** no plant cap, no timers for growth, bloom or death, no most flowers or largest size per species.
- **Balance:** water and energy are booked. After every step, what plants and ground hold changes exactly by what came in and went out.
- **Shortcuts:** the rest gate (`engine/rest.mjs`) must see every input of a decision. Each new input is watched or named in the report with the reason why not, and the gate is compared with the full decision over random settings, not only at the presets.
- **Code style:** JSDoc types on exports and typed-array fields, no per-frame logging, no allocation per plant and turn on the hot path, errors that name the value and the fix, no old code kept for compatibility.

## Decisions (grill of 2026-12-26)

**The meadow**
- **GF1 Flowers and grass share one meadow,** in two steps: the flower alone first, then the mix.
- **GF2 A slider sets the flowers' share of the automatic seeds,** drawn at random per seed. No pattern of patches.
- **GF3 Both modes bloom.** Walking has its own, faster values and blooms sparsely; standing is clearly richer.
- **GF4 Today's limits stay:** a step under 5 ms on average and at least 60 fps in a full meadow.

**The economy**
- **GF5 Reproduction is a plant's only goal** (the user). Water and energy keep their shortage curves; the fixed least worth of energy (`energy_value_min`) no longer stands alone but is scaled by what energy buys at most in reproduction.
- **GF6 The need to reproduce is an S-curve,** as the secondary needs of the user's economy simulator: `value = (1 - min) / (1 + exp(a * x - b)) + min`, with x as supply over demand. The demand grows with the plant's living leaf area; the supply is the seeds per second its open flowers can make. So each further flower is worth less.
- **GF7 A flower costs energy to build and energy and water to keep.**
- **GF8 Dear enough, not too dear** (the user): a plant must neither bloom from one leaf and wait, nor never bloom.
- **GF9 Seeds need an open flower,** and each seed is a decision of its own. In the simulation a flower that had to make seeds all the time drained the plant when seeds were dear.
- **GF10 A parent sends its seeds out blindly** (the user). It cannot know whether one will root; a seed that lands on dry or taken ground or outside the arena is lost with its energy. The flowering species does this from the start, the grass from Phase 5.
- **GF11 The economy decides what goes without water.** In a shortage every leaf and flower drinks in the order of its worth per water, instead of the youngest leaf first. The flowering species from the start, the grass from Phase 5.
- **GF12 A plant survives blooming and seeding.** It dies only of shortage, as the grass does.

**The plant and its look**
- **GF13 Stems grow, branch and are drawn.** The first leaves form a low tuft; stems rise from it.
- **GF14 A stem's tip offers a leaf and a flower until it has made its first flower, then only flowers.** Worth decides when.
- **GF15 A flower is a bud that opens and then stays open** until it wilts. No pods; seeds stay invisible.
- **GF16 Flowers are drawn 2 to 3 times real size,** with a slider; leaves and stems at real size. A real flower of 2 cm covers 4 to 7 pixels.
- **GF17 Flowers shade by their drawn size,** their own plant included.
- **GF18 Colour:** each plant has a base colour in the pink range, each flower starts at random near it, and darkens towards violet with age. The centre is pale.
- **GF19 A wilting flower droops, loses colour and fades on its stem.**
- **GF20 Scripts generate leaf, stem and flower,** with the opening, as for the grass leaf. Proportions and colours follow the photo. Generated textures stand in, in the final file layout (GE19).

## Values and reference numbers

Measured on 2026-12-26 on the grass with its seeds turned off, taking away what a plant holds above 95% of its store:

| | lone plant | full standing glade, 60 s | walking glade |
|---|---|---|---|
| Leaf area, full-size leaves | 16.9, settled within 15 s | 11.6 | 7.3 |
| Plants with a full store | all | 88% | about 40% |
| Spare energy per plant, leaf/s | 5.9 | 4.9 | 2.1 |
| Age at the first surplus | 10 s | 10 s | 3 s |

With seeds on, 96% of the plants of a full standing glade hold a ripe seed that finds no place. Plants that wither after the foot leaves still hold over 80% of their energy: they lack water.

One-plant simulation, starting values: flower 4, its upkeep 0.15 per s, seed 3, 0.1 seeds per s and flower, 0.06 seeds per s wished for per leaf, S-curve a 8 and b 5, `rate_base` 0.17.

| Price of a flower | 1 | 4 | 16 | 32 |
|---|---|---|---|---|
| Leaf area at the first bloom, worth derived (GF5) | 5.0 | 7.9 | 9.6 | 9.6 |
| The same with a fixed worth of a flower | 0.8 | 2.5 | 8.3 | 14.1 |

Derived worth ended at about 17 leaves and 7 to 9 flowers at every price here. `rate_base` near 1 stunted the plants, and walking uses 1 for the grass, with a much higher income: check walking apart. These are expectations, not targets; Phase 2 sets the targets.

The real plant: 15 to 30 cm tall, flowers about 2 cm wide with four petals on a narrow tube, leaves narrow and slightly toothed, flowers opening from the bottom of a cluster upwards.

## Phase 1: Several kinds of organs

At the end of this phase the engine can hold plants with stems, leaves and flowers, and the grass grows exactly as before. Nothing new is visible.

**Facts:**
- One organ type is built into the engine: `species.organs.leaf` is read in `engine/plant.mjs`, `needs.mjs`, `projects.mjs`, `rest.mjs`, `pose.mjs`, `species.mjs` and in `render/field.mjs`.
- A rule returns one offer or null; `offerOf` and `plan` in `engine/projects.mjs` expect one leaf in each placement. A place that refused is not asked again until its string or species changes (`index.refusedBy`), so a rule may depend only on its `RuleContext`.
- `dropEmptyShoots` in `engine/string.mjs` strips a shoot without living leaves, so a stem could not outlive its leaves.
- A blade in the light map is 4 sample points (`engine/blade.mjs`), placed from its shoot, age and enclosing sheaths. A leaf's place on its shoot comes from sheath lengths; there is no stem.

### 1.1 Organ types in the engine (Opus, wave 1)

- **Owns:** `engine/species.mjs`, `engine/plant.mjs`, `engine/plant-index.mjs`, `engine/projects.mjs`, `engine/needs.mjs`, `engine/rest.mjs`, `engine/string.mjs`, `engine/slots.mjs`, `species/grass.mjs`, their tests and `cobeart-app/test/helpers/`
- **Why Opus:** organ types meet in the order within a step, the bookkeeping and the rest gate.
- **Scope:**
  - A species names its organ types; each has a cost, its flows (income, upkeep, water) and its times. A leaf is one type, a flower a type without income. The engine names no species.
  - A place may offer several builds; each is a candidate with its own worth, and the one started is kept as today (GM12).
  - Which organs keep a shoot alive is stated by the species.
  - Reproduction, S-curve and blind seeds are not part of this WP; it leaves the place where the worth of an organ without income comes from.
- **Must pass:** the growth fingerprint of the grass equals the base commit's; a test species with two organ types and two offers per place keeps both balances after every step and rests only where the full decision would do nothing, over random settings; the step in the full standing glade is at most 3% slower than the base in alternating runs.

### 1.2 Stems (Opus, wave 2)

- **Owns:** `engine/blade.mjs`, `engine/light.mjs`, `engine/pose.mjs`, `engine/string.mjs`, `engine/species.mjs`, `engine/plant.mjs`, their tests
- **Uses:** 1.1
- **Scope:**
  - A stem segment as an engine symbol with length, thickness and direction. It grows to its length with age, carries what stands above it, and costs energy by its size. Organs and side shoots take their place from the segments below them.
  - An organ's shape in the light map comes from its type: a blade as today, a flower as a level disc of its drawn size (GF17). Stems do not shade, as they are thin and seen end on.
  - The records for the renderer gain what stems and flowers need, in a layout of their own; the leaf layout stays.
- **Must pass:** the grass fingerprint is unchanged; a flower on a branched stem lies within 1 mm of a direct calculation at any age; adding and removing organs in mixed order returns the light map to all zeros; a flower shades its own plant's leaves by its area.

**For the user at the gate:** nothing to look at. The orchestrator reports speed and the fingerprint.

## Phase 2: The flowering plant's life

At the end of this phase the flowering species lives in the simulation and on the page for single plants, with simple stand-in shapes. WPs are written at its start, with what Phase 1 left behind. Contents:

- **The species** (new `species/stock.mjs`): its rules for tuft, stems, branching and flowers (GF13, GF14), and its values with slider ranges, for standing and walking.
- **Reproduction** (GF5 to GF9): the need and its curve in `engine/economy.mjs` or beside it, worth of energy derived from it, seeds that need an open flower.
- **Water by worth** (GF11) and **blind seeds** (GF10), for this species.
- **First step, before the WPs:** port the one-plant simulation's formulas into a branch of the real engine and repeat its sweeps with water, neighbours and geometry, in both modes. The results set the targets.
- **To check, from GF8:** over a wide range of flower and seed prices no lone, watered plant blooms with fewer than about 4 leaves, and every one blooms within its life. Seedlings under a dense canopy may stay without flowers.
- **`dev/plant.html`** shows the species, its need to reproduce, and what a flower is worth.

**For the user at the gate:** single plants on the plant page, in both modes. Structure and number of flowers are the question, not looks.

## Phase 3: Shapes and drawing

At the end of this phase the world can show a meadow of flowers alone. WPs are written at its start. Contents:

- **Bakes** (`dev/organ/`): leaf, stem and flower with bud, opening, open and drooping stages (GF15, GF19, GF20).
- **Renderer** (`render/organ/`): stems and flowers as further instanced draws, with wind that carries a flower along with its stem. `GLSL_WIND` becomes a function once a second organ shader exists.
- **Colour** (GF18) from plant, flower and age; no texture per colour.
- **Flower size** (GF16) as a slider that also reaches the light map.
- **A temporary choice of species** for the whole meadow, which Phase 4 replaces.

**For the user at the gate:** a standing and a walking meadow of flowers in `npm start`. The look of the flower is the question.

## Phase 4: The mixed meadow

WPs are written at its start. Contents:

- **Several species in one pool,** one light map and one ground. The light map has one `extinction` today, taken from the grass values. Drinking, seeds, spacing and drawing take a plant's own species.
- **The share slider** (GF2), and the panel, presets and `D` dump with values for each species.
- **To check:** whether one species crowds out the other, over several minutes and shares, in both modes. A share of 0 gives today's grass exactly.
- **Speed** (GF4), with the mix that costs most.

**For the user at the gate:** the mixed meadow in both modes.

## Phase 5: The grass follows

The grass takes over blind seeds (GF10), water by worth (GF11) and reproduction as its goal (GF5), so that all species share one set of rules. This changes how it grows on purpose:

- **Expected:** it spreads more slowly, as lost seeds must be paid again; plants in a full meadow keep paying for seeds, so fewer of them rest and a step takes longer. Measure both before building.
- The user agrees to the new reference numbers. The old rules are then removed from the engine.
- `BRIEF.md` and `CLAUDE.md` describe the finished model.

## Deferred (not in this roadmap)

- **Falling petals** (the user likes this idea very much, 2026-12-26): petals of a wilting flower come loose, drop and lie on the ground for a while before they fade, as in the photo.
- **Tuning both presets in the arena** (`GM` Phase 4, deferred by the user on 2026-12-26): size and fullness, how fast plants appear behind a walking foot, how quickly a standing meadow spreads, lingering and wilting, with `foot_role`, `R`, `water_input`, size and spacing. A warning for then: a resting plant's water for photosynthesis is an estimate, within 1% at the presets but 10 to 25% too high in up to 2% of random settings. If the ground dries oddly fast, look at `remember` in `engine/rest.mjs`.
- **A seeding burst at each footfall** (dropped for now, 2026-12-24): the foot crossing a low height plants a dense patch. Needs a much lower automatic rate in walking.
- **Music shapes the light** (the user, 2026-12-24): aspects of the music turn the constant light into one that differs across the arena.
- **Painted textures** from the user (GE19). Not to be raised before early January 2027.
- **Structure and speed:** `sim/rng.mjs` belongs beside the engine, which imports it. `GrassField` splits into wind and leaf records (likely in Phase 3). `spill` over the span of wet cells per row instead of their box, 1 to 2% of a frame, about 15 lines.
- **Carried over:** wind gust tuning and hand-driven wind; the wind clock's loss of precision over long runs; both feet, audio, an ellipsoid foot field, automatic preset switching.

## Outcomes

One subsection per phase: commit ids, test results, decisions, lessons, and the next phase's base commit.
