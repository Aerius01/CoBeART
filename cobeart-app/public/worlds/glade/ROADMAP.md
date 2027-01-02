# Glade rework roadmap (GR)

Load the `orchestrate` skill before any implementation work. The user names the phase to run.

**Roadmap ID:** `GR`. Scope: one new growth engine for all species of Glade. A plant is a network of stem pieces with leaves and flowers, limited by water pressure, and decides by the value of its options. It replaces the engine of `GE`, `GM` and `GF`. Decisions are numbered `GR1`, `GR2` and so on.

**Status (2027-01-02):** Phases 1 and 2 are done and merged to `main`. Next: Phase 3, the meadow, from the head of `main`, beginning with its grill.

**How detailed this is:** each phase has its own grill. Phase 1 has packages worked out as a proposal; the later ones have only their goal, rough packages, what must hold and the questions known so far. Files, interfaces and checks of a package are settled in its phase.

**Starts from:** `main`, into which `GF` Phase 5 was merged on 2026-12-30 (`c05fef8`).

**Where this file lives:** here, committed, so that agents find it in their worktrees. `GF`'s roadmap is archived as `implementation/glade/archive/FLOWERING_ROADMAP.md` (local).

**Sources** (local ones by absolute path, as worktrees do not have them):
- `/home/david-james/Desktop/CoBeART/glade-rework.md`: the user's ideas.
- `/home/david-james/Desktop/CoBeART/implementation/glade/rework_prototype/`: throwaway prototype of the whole model. Read `FINDINGS.md` first, then `plant.mjs` for the formulas and `species.mjs` for start values. **Its code is not to be copied as it stands.**
- `/home/david-james/Desktop/24-economy-simulator`: the user's economy simulator, source of the value curves and the weighted draw.
- `BRIEF.md` in the glade folder: behaviour of the world today. What it says about ground, foot, light and seeding still holds unless a decision below changes it.
- Completed roadmaps in `implementation/glade/archive/`.

## The idea

Every plant follows the same rules. It keeps its organs alive first, and spends what is left on reproduction. Water is pushed up from the roots and loses pressure on its way, so a stem can only be so long and carry so much. Leaves shade each other, and each root ring costs more than the last. A species is a set of values and a short list of what it may do where. Size, height, number of flowers and time of bloom are stated nowhere: they emerge.

## Project facts

To be verified at the start of each phase.

- **Worktree base:** `.claude/settings.local.json` sets `worktree.baseRef: "head"`.
- **Ports:** `3000 + 100 * phase + wp`; 3000 is the orchestrator's. Start a hub with `PORT=<port> node server.js` from `cobeart-app/` and stop it by PID.
- **Worktrees:** run `npm ci` in the worktree's `cobeart-app/` before tests or a hub.
- **Browser checks:** `playwright-core` from the npx cache, headless Chromium with `--ignore-gpu-blocklist`: `--use-angle=vulkan` for pictures, `--use-angle=gl-egl` for speed. For speed set `__NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia` and check that the GPU name is the RTX 4070. Screenshots go under the repo's `.playwright-mcp/`. Target: Chromium only. The user judges looks in Electron (`npm start`).
- **Time:** a step is `dt` = 1/60 s; a plant decides about 6 times per second, staggered by `id`, so every 10th step (`engineInterval` in `sim/plants.mjs`).
- **Speed today** (`node dev/step-bench.mjs mix standing`, 4,085 plants, 2026-12-30): step 4.7 ms on average, slowest 5 s 13.6 ms, 83% of turns rested.
- **Files no WP edits:** `ROADMAP.md`, `BRIEF.md`, `CLAUDE.md`.
- **Gate commands**, from the repo root unless noted, each capped with `timeout`:
  - `cd cobeart-app && npm test`
  - `node scripts/fitness.mjs` and `node --test scripts/fitness.test.mjs`
- **Measurements** finish in about a minute: split them over processes (the machine has 32 cores). Speed runs are the exception: alternate at least 8 runs on fixed cores with nothing else running.

### Constraints every agent follows

- **Fitness rules:** nothing under `public/worlds/`, including `.md`, may contain a socket client call, the socket library name or a hub namespace path. No literal `3000` in non-test `.js` or `.html` under `public/`.
- **Modules:** ES modules without a bundler. `growth/`, `engine/`, `sim/`, `species/` and `params.mjs` never touch the DOM, `window` or WebGL. Tests are CommonJS files in `cobeart-app/test/` that `import()` the modules. Runtime code never imports from `dev/`.
- **Engine boundary:** the engine takes and returns plain numbers, objects and typed arrays. It knows neither the renderer nor any species by name.
- **Randomness:** seeded per plant; the same seed and foot path give the same glade.
- **Emergence:** no plant cap, no growth stages, no timers for growth, bloom or death, no largest size, height or number of flowers. A rule says what is allowed, never what must happen.
- **Balance:** water and energy are booked. After every step, what plants and ground hold has changed by exactly what came in and went out.
- **Rest:** a shortcut that skips a decision must see every input of that decision, and is compared with the full decision over random settings, not only at the presets.
- **Code style:** JSDoc types on exports, no per-frame logging, errors that name the value and the fix, no old code kept for compatibility.
- Code broken on purpose (to see whether a test notices) runs only under a memory limit: `systemd-run --user --scope -q -p MemoryMax=2G -p MemorySwapMax=0 timeout 100 node --test <files>`. A failing `deepEqual` of long arrays or large plants takes memory with the square of their size; one took 24 GB on 2027-01-02 and the kernel killed the user's editor. Tests compare long arrays with `assertSameNumbers` (`cobeart-app/test/helpers/same-numbers.js`) and large objects with `assert.ok(isDeepStrictEqual(...))`.

## Decisions (discussion with the user, 2026-12-30)

**Growth**
- **GR1 Survival first, reproduction from the surplus.** Needs for water and energy are the summed upkeep of all organs. Survival has a value of its own; replaces GF5.
- **GR2 The wish for seeds grows with living leaf area** (as GF35). No stages and no memory of temperature or age.
- **GR3 No hard cap on size.** Every way of growing has a rising cost or a falling return.

**Stems and water**
- **GR4 Stems have a resistance, not a largest flow.** Pressure falls along each piece with the flow through it, and an organ drinks only where enough is left. This replaces the cost that grows with the place (GF31).
- **GR5 Stems do not thicken.** Possible later.
- **GR6 The grass is built from stem pieces and leaves,** as every species.

**One set of rules**
- **GR7 All species share the same actions:** leaf, stem piece, branch, flower, root ring, seed. A species is its values plus rules as data, such as "no branch below the third piece". No code names a species.

**Energy**
- **GR8 One store at the base.** Leaves feed nearby organs first; only the surplus or shortfall of a branch passes the base. Its size comes from root rings and stem length. Plants do not value that when they build.
- **GR9 Energy resistance is 0 until Phase 6,** which equals one shared store. It stays only if it adds something visible.

**Shortage and dropping**
- **GR10 In a shortage organs are served in order of worth per unit used,** as far as pressure and ground allow. A stem piece ranks with the best it carries. What gets nothing withers.
- **GR11 Dropping on purpose goes by branch, from the tips down:** own value, plus side branches where positive, plus what could still grow there, at averaged prices. An organ worth its keep at the prices of the moment stays too (GF34). The averaging time is a value of the species. Replaces GF23 and GF66.

**Choice and planning**
- **GR12 Real weighted chance** from the plant's own random numbers. Only options that pay enter the draw, so a settled plant draws nothing and rests. How strongly the best is favoured is a value of the species.
- **GR13 Each turn: draw one option, pay up to its most per turn, draw again** from the rest while energy is left. Begun projects compete with new ones, by what is left to pay. Nothing forces a plant to finish.
- **GR14 Planning looks up one imagined stem** in about 3 allowed directions, up to about 5 pieces or the first place where a flower is allowed. The stop with the best return counts; only its first step is paid, then it plans anew. Present light, pressure and prices are used.

**Roots**
- **GR15 Plants share the water of a cell by root strength,** a value of the species per ring (start: grass 6, stock 4), not by turn order. What a plant does not need stays in the ground.
- **GR16 A ring is added for the water it brings less its upkeep, and dropped if it no longer pays** at averaged prices. Each ring adds the same area and costs steeply more.

**How we work**
- **GR17 Emergence before realism:** plants should look right in most cases, not all.
- **GR18 The smallest distance between plants stays** (`min_spacing_mm`, 75). With it the prototype's meadow settles by itself; no further rule for seedlings is needed.
- **GR19 Plentiful energy is a matter of tuning** costs and income (Phase 4).
- **GR20 Speed does not hold back the design:** implement, then time, optimise and reevaluate (Phase 5).

**Grill of Phase 1 (2027-01-01)**
- **GR21 An empty place may grow again** what it lost: leaf, flower or stem piece. Replaces GF24.
- **GR22 The stock's tuft and its ring of leaning stems are rules in its data** (GF38), not left to emerge.
- **GR23 Plants store no water.** They drink what they use at the moment; wilting time is the only buffer.
- **GR24 Whether and how the grass's ears are drawn is decided in Phase 2.** To the engine they are flowers.
- **GR25 A bare plant lives on** while its roots live and its store can still pay for a leaf. Roots wither too.
- **GR26 Shade grows with the organ** (the user, against the recommendation): a leaf or flower shades by its present size, as today (GF53), which keeps the simulation truer. Plans and judgements use the full-grown size. Full shade from birth is a possible concession if speed becomes a problem (Phase 5).
- **GR27 Light uses the shape of the drawn blade,** at the prototype's leaf sizes.

**Phase 1, review and gate (2027-01-01)**

- **GR28 What is not built yet is judged by drier ground** (three quarters of its wetness), in pressure and in the price of water, and with its own thirst counted: what is built dries the ground. What could still grow on a piece that stands, and rings, are judged by full ground, so that a short drought costs nothing healthy. All of it in `growth/outlook.mjs`.
- **GR29 A new organ must leave every served piece its least pressure**, with all leaves counted as photosynthesising.
- **GR30 A plant without leaf or flower pays for one leaf at a time** (GR1, GR25).
- **GR31 Settled means that a lone plant builds and loses nothing after 180 s** (the user), not that it is the same at 60 s.
- **GR32 No general brake against building and losing the same thing** (the user): each cause is found and cured in the economy.

**Grill of Phase 2 (2027-01-02)**

- **GR33 Two grasses are kept until the user has compared them in the arena** (the user): `plain`, whose pieces are all 12 mm long, as now, and `tuft`, which starts with 8 pieces of 2 mm. They differ only in `tuft_pieces` and `tuft_length_m`, so no code knows of them. `plain` is the start value. Alone the tuft looks fuller (17 to 18 leaves and 3 ears at 60 s instead of 9 to 10 and 2); from above in the meadow the user expects `plain` to look good with fewer leaves to draw.
- **GR34 The grass's ears are drawn,** on stalks of 10 to 12 cm, a value of the species (settles GR24, replaces GF57).
- **GR35 The model of the grass is annual meadow grass,** *Poa annua*, with open seed heads.
- **GR36 Leaf sheaths wrap the grass's stem pieces;** only a bare piece shows as a thin tube.
- **GR37 Shortage looks as approved in `GF`** (GF19, GF44, GF46), by the health of each organ. The plant as a whole does not sag.
- **GR38 A lost branch wilts in place for about 1 s, all parts together, then fades for about 1 s.**
- **GR39 Values change in Phase 2 only as far as the shapes need,** with the checks of 1.7 still passing; sizes are set in Phase 4.
- **GR40 The plant page is rewritten for the new engine,** in place of the old one.
- **GR41 Grass blades are drawn as wide as the engine counts them,** 5.7 mm instead of the bake's 9.1 (the stock: 13.95 instead of 13.03).
- **GR42 Seed heads have real size,** about 5 cm and airy. They open pale green and ripen to straw with age; the stalk rises with a narrow closed head, which then spreads, within `open_s`.
- **GR43 An ear shades by its solid part** (`radius_m`, 4 mm), not by its drawn outline.
- **GR44 The shape of the stock is fine for now** (the user, from the pictures of 2.4), with 2.7 stems. The user wants to refine the behaviour of each plant once this roadmap is done.
- **From pictures of single plants the user prefers the tuft** (2027-01-02). The comparison in the arena (GR33) still decides, as there it grows nearly twice the leaves.

**Still in force from `GF`:** blind seeds (GF10), seeds paid only from what is spare (GF37), survival of blooming (GF12), leaf or flower at one place decided by the first payment (GF25), flowers and wide leaves shade by their drawn size (GF17, GF39), the look (GF16, GF18 to GF20, GF26, GF40 to GF48), the share slider (GF2).

## What the prototype showed

Means of lone plants; lengths in cm, times in simulated s. Reference points, not targets.

| | grass | stock |
|---|---|---|
| Leaves, flowers, height | 10.2, 1.4, 7.4 | 12.4, 5.5, 14.6 |
| Leaves at first bloom | 5.7 | 9.7 |
| Identical at 60 and 240 s | 20 of 20 | 20 of 20 |
| Leaves left after 4 s dry, 30 s later | 96%, 98% | 29%, 97% |
| Height crowded, crowded without shade | 8.0, 7.4 | 17.9, 16.5 |

- **Meadow** at 75 mm: 114 to 119 plants per m² at 240 s, about a third grass.
- **Energy:** lone plants earn 3 to 4 times their upkeep, so water makes nearly all decisions.
- **Speed, unoptimised:** 40 to 58 ms per step for 4,085 growing plants, 3.8 ms settled with 96% resting.

Lessons to build in from the start:
- **A plan is judged more strictly than a build** (pressure margin 0.05 against 0.02), or a plant builds and drops the same piece for ever.
- **The worth of a ring counts the losses in the stems too,** or plants do not grow the roots they need.
- **Fault, water by turn order:** plants took their share of what was left at their turn. Of two equal plants on scarce ground the first drank about 30% more. Phase 3 must do better (GR15).
- **Fault, leaf and flower on one piece:** both options were paid in the same turn (9 of 428 pieces). 1.5 must close the other option at the first payment.

## Phase 1: The engine

At the end a single plant of either species lives by GR1 to GR16 in Node, tested, beside the old engine. The world does not use it yet and looks the same.

- **New folder `growth/`** in the glade folder. It imports `engine/light.mjs`, `engine/blade.mjs` and `sim/rng.mjs` and nothing else of the old engine, and changes none of them. Phase 3 deletes the rest of `engine/`.
- **Units:** m, s, rad; leaf area and energy in full-size leaves (200 x 13 mm, 14.352 cm² flat; 1 energy is what one costs); water in the prototype's unit. The prototype uses cm and 10 cm² of leaf, so with `k = 10 / 14.352`: energy amounts and costs x k; a wish per leaf area / k; per cm x 100 to per m; what is given per 10 cm² of leaf stays for energy and is / k for water.

**Verified 2027-01-01:** `placeBlade` and `placeFlower` of `engine/light.mjs` take plain shapes and serve the new plants as they are: a leaf on a piece is `shoot = {base: piece.end, azimuth, splay}`, `sheath_m: 0`, `enclosing_m: 0`, and `areaFactor` widens it. 567 tests, fitness and the prototype's table pass and repeat.

**Interfaces**
- **`Piece`** (`growth/tree.mjs`): `parent`, `kids`, `end` [x, y, z] in plant coordinates, `azimuth`, `splay`, `length_m`, `place` (from 1 on its axis), `order` (0 is the main axis), `turn` (azimuth its axis's leaves count from), `jitter` (of its leaf's azimuth), `birth`, `health`, `leaf`, `flower`, `paid` `{leaf, flower, stem, branch}`. Piece 0 is the crown, without length. The list keeps parents before children, so one pass up and one pass down solve any sum over the network.
- **`Organ`** (`growth/tree.mjs`): `kind` ('leaf' or 'flower'), `piece`, `birth`, `health`, `slot` in the plant's blades, and the shape that `placeBlade` or `placeFlower` reads.
- **`Direction`** `{azimuth, splay, turn, jitter}`: all that chance decides about a piece and its leaf. It is drawn when a plan is made, so that what is built is what was planned.
- **`allows(species, action, order, place)`** (`growth/species.mjs`): the only reader of the rules.
- **`shade.mjs`:** the only writer of the light map.
- **`solvePressure(plant, atBase)`** (`growth/network.mjs`): writes `flow`, `pressure` and `resistance` of every piece from its `draw`.
- **`Prices`** (`growth/worth.mjs`): `{energy: {value, rate}, water: {value, rate}}`, once for the moment and once averaged.
- **`Option`** (`growth/plan.mjs`): `{piece, action, cost, left, ratio, net, direction}`, `piece` null for a ring. `cost` and `left` are of the next step only; `ratio` and `net` (worth less what is left to pay) are of the whole plan. It pays when `ratio` is above 1. The list holds those that do not pay too, as losses ask what could still grow.
- **`Around`** (typedef in `growth/tree.mjs`), what the world hands a plant for its turn: `{map, own, place, time, soil, soilMore, soilLess}`, each soil `{wetness, share}`: the mean fill of its cells from 0 to 1, and the water per s it may take; with its rings, one more and one less. The engine never reads the grid.

### 1.1 Species as data, and the tree (Sonnet, wave 1)

- **Owns:** `growth/species.mjs`, `growth/tree.mjs`, `growth/species/grass.mjs`, `growth/species/stock.mjs`; tests `glade-growth-species`, `glade-growth-tree`, `helpers/glade-growth-plants.js`
- **Scope:** the typedef and checks of a species (values, rules, errors that name value and fix); `allows`; creating, adding and removing pieces, leaves and flowers with their geometry; removing a branch with all it carries; the two species with the prototype's values converted; a test helper that builds plants by hand.
- **Must pass:** each check fails on a bad value with its name in the message; positions of a hand-built tree match a slow recomputation from the ground within 1e-12; the list's order, `kids` and the count of branches hold after 1,000 random builds and removals; a removed branch is returned whole and nothing else is touched; an imagined piece and its leaf equal the built ones exactly; converted costs and flows per cm² and cm equal the prototype's within 0.5%, each value of `species.mjs` of the prototype named in the test; no species name outside `growth/species/`.

### 1.2 Water and energy in the network (Opus, wave 2)

- **Owns:** `growth/network.mjs`; test `glade-growth-network`
- **Uses:** 1.1
- **Why Opus:** serving in a shortage changes the flows it depends on.
- **Scope:** pressure from roots to tips (GR4); serving everyone, or by a given rank in a shortage with the pieces on the way (GR10); energy made, upkeep paid, store size (GR8). The energy pressure exists with a resistance, which is 0 in both species. How much water the plant could draw with n rings, losses in the stems included.
- **Must pass:** pressure equals a slow walk to the ground on 200 random trees within 1e-9; no served organ below the least pressure; in a shortage no unserved organ could be served beside those that rank above it; served water never exceeds the share; with resistance 0 all organs see the same store; a stem with one organ at its top has the largest length that the formula gives by hand.

### 1.3 Prices and worth (Sonnet, wave 2)

- **Owns:** `growth/worth.mjs`; test `glade-growth-worth`, its fixture
- **Uses:** 1.1
- **Scope:** price curves for water and energy, averaged prices, the S-curve of the wish for seeds (GR2), worth of leaf, flower, piece and ring with discounting. Formulas as in the prototype's `plant.mjs`, "Prices and worth".
- **Must pass:** worths equal the prototype's for 200 random inputs within 1e-9 after conversion (fixture written once from the prototype, committed in `test/fixtures/`); every curve monotonic over its range; a further flower is always worth less than the one before; averaged prices reach a new steady value by 63% after the averaging time.

### 1.4 Light and shade (Opus, wave 2)

- **Owns:** `growth/shade.mjs`; test `glade-growth-shade`
- **Uses:** 1.1
- **Why Opus:** a growing organ must be judged by what it will be, in a map that holds what it is.
- **Scope:** entering organs in the light map, moving them on as they grow (GR26), taking them out; the light an organ catches now and would catch full grown; the same for one not built yet; what an organ takes from the plant's own leaves. Light in units of what a full-grown leaf of the species catches unshaded on an upright piece.
- **Must pass:** after 1,000 random builds, steps of growth and removals the map equals one filled anew, and is zero once all are gone; light equals a slow sum over all points; a planned leaf has the light it has once grown, when nothing else changed (1e-9); an organ's own shade never counts against it; reading leaves the map as it was; a grown plant writes nothing.

### 1.5 Planning and choice (Opus, wave 3)

- **Owns:** `growth/plan.mjs`, `growth/choice.mjs`, `growth/species.mjs` (one constant); tests `glade-growth-plan`, `glade-growth-choice`
- **Uses:** 1.1 to 1.4
- **Why Opus:** plans and builds must agree, or plants churn.
- **Scope:** the options of a plant and the walk up imagined stems (GR14); the draw and the payments (GR12, GR13); the first payment settles the direction and closes the other option of leaf or flower.
- **Must pass:** a planned leaf has the same light, once grown, as in its plan when nothing else changed (1e-9); share of draws over 100,000 tries within 1 point of the stated weights; at the strictest value always the best; nothing drawn when nothing pays, and the random state unchanged; no piece with leaf and flower over 100 lives; payments never exceed the store.

### 1.6 Losses (Opus, wave 3)

- **Owns:** `growth/losses.mjs`; test `glade-growth-losses`
- **Uses:** 1.1 to 1.4, and `Option` as written above; tests make their options by hand
- **Why Opus:** wrong here means plants that strip themselves or never let go.
- **Scope:** withering of what got no water or energy, roots too (GR25); dropping by branch (GR11) and of rings (GR16); what comes back of the cost; death (GR25).
- **Must pass:** a side branch of negative worth does not count against its parent; a bare stem with a paying option stays, without one it goes from the tip down; an organ that still grows is judged full grown; a short drought drops nothing on purpose that pays at averaged prices; a bare plant with roots and enough store lives; each rule has a test that fails without it.

### 1.7 A life, and the lab (Opus, wave 4)

- **Owns:** `growth/plant.mjs`, `dev/growth-lab.mjs` (its world now in `dev/growth-world.mjs`); tests `glade-growth-plant`, `glade-growth-lives`
- **Uses:** 1.1 to 1.6
- **Scope:** the order of a turn: light, water, energy, prices, losses, seeds, options, building. Books of water and energy. Rest after a decision without action. The lab runs lone plants, a crowd and droughts from the command line, in parallel, in under a minute, and prints a table as in "What the prototype showed".
- **Must pass:**
  - books balance after every turn for both species over whole lives with droughts and 40 random settings (1e-9)
  - no lone plant, 40 per species, builds or loses anything from 180 to 240 s (the user, 2027-01-01; it was: identical at 60 and 240 s); they still stop with free branching and rings that cost in step with their number
  - at a quarter, once and four times the stem resistance the stock's height falls each time
  - at least 90% of lone plants bloom, none before its third leaf; back to at least 80% of their leaves 30 s after 4 s dry
  - resting plants equal plants forced to decide, over 40 random settings with droughts
  - `npm test`, fitness; the world's code is unchanged

**For the user at the gate:** the lab's table beside the prototype's. No picture yet.

## Phase 2: The look of single plants

At the end the plant page shows both species of the new engine with real leaves, stems and flowers, and the user has judged their shapes. The world still runs the old engine.

**Must hold:** the record layouts of `render/organ/` stay, so shaders and bakes serve both engines until Phase 3; what is drawn stands where the light map has it; the checks of 1.7 still pass.

**From Phase 1**
- A piece or organ built in a turn has no light, pressure or `isServed` until the next one; `Turn` does not say what was built or lost, decide with the renderer whether it should.
- In the first minute 4 to 7% of all stem pieces go again within a second of being built, mostly two or more from one turn; look whether it shows as flicker.

### 2.1 Drawing records from the new plants (Opus, wave 1)

- **Owns:** `growth/drawing.mjs` (new), `growth/plant.mjs`, `growth/losses.mjs`, `growth/species/grass.mjs`, `render/organ/` except `flower-*.mjs`, with `render/organ/growth-look.mjs` (new), the call sites of `drawPlants` and `capture` (`render/renderer.mjs`, `dev/plant.html`, `dev/organ-bench.html`, `dev/organ-check.html`), and the tests of these.
- **Scope:** `takeTurn` reports what was lost (`Turn.lost`, organs and pieces) without any change of growth. `growth/drawing.mjs`, pure, remembers per plant what the drawing needs beyond the plant (health before the turn, lost parts that still wilt or fade) and writes leaf, lift, stem and flower records in the present layouts, and the pose clock, with P = `pace.build_s`. A part that is dropped wilts for 1 s and then fades for 1 s, a withered one fades for 1 s; a lost branch does so as one (GR38). Wind phase and texture variant come from numbers the piece already has, never from the plant's random numbers. `render/organ/growth-look.mjs` holds what only the drawing needs of a species: bakes, `bendHeight`, stem thickness, sheaths or not, drawn radius of a flower, colour age. Renderers take a `PartShape` instead of an old species, with the new field `bladeWidth` (GR41), which is 1 for the old engine. Leaves of a sheathed species wrap their piece; its tube is drawn only while no full-grown leaf covers it (GR36). `GRASS_TUFT` beside `GRASS` (GR33), and the ear's stalk of 0.12 m, splayed by 0.1 rad.
- **Must pass:**
  - growth is unchanged: a fingerprint of 60 random worlds over at least 300 turns equals that of the base commit, for the stock and for the grass with its old stalk values; the tests of 1.7 pass with the new ones
  - for random plants after 60 s, grown and half grown: every leaf record's base is its piece's end (the piece's start with a sheath of the piece's length), every flower's centre is where `placeFlower` has it, every tube runs from its parent's end to its own, to 1e-6 m
  - between two turns nothing jumps: read just before and after each turn of 200 random lives with droughts, every base moves by less than 0.5 mm and no health or opacity by more than 0.02, lost parts included
  - after a loss every record is gone within 2.5 s, also of a plant that died
  - capture of the old species is bit-identical to the base commit; a captured grass blade is 5.7 mm wide at its widest, without a gap at the collar
  - `npm test`, fitness

### 2.2 The seed head (Opus, wave 1)

- **Owns:** `dev/organ/ear_mesh.py`, `dev/organ/bake_grass_ear.py`, `dev/organ/tests/test_grass_ear.py`, `assets/organs/grass_ear.vat.glb`, `render/organ/flower-*.mjs`, `cobeart-app/test/glade-organ-bake.test.js`, `cobeart-app/test/glade-grass-ear.test.js` (new).
- **Scope:** the open seed head of *Poa annua* after photos, generated by a script in the format of `bake_stock_flower.py`: part 0 the branches, part 1 the grains, the same stages, `stalk_z` -0.8 and `unfolds` 0.45, so that with a drawn radius of 0.031 m the head reaches from 25 mm below to 25 mm above its centre. Up to `unfolds` it is a narrow brush, then it spreads; the last stage is wilted: drooping and closed up. The flower renderer colours it by what the bake says it is: pale green when it opens, straw with age over `colourAge`, dry by lost health, without a petal image. The signatures of `loadFlowerAssets` and `createFlowerRenderer` stay, and the stock's flower is drawn exactly as before.
- **Must pass:** the script gives the committed file byte for byte; the head stays in its bounds at every stage and its width grows steadily after `unfolds`; at most 250 triangles; capture and pixels of the stock's flower equal those of the base commit; pictures from the side and from above at 0.28 px per mm beside the photos used; `npm test`, the Python tests, fitness.

### 2.3 The plant page (Sonnet, wave 2)

- **Owns:** `dev/plant.html`, `dev/growth-row.mjs` (new), `dev/plant-view.mjs`, `dev/growth-world.mjs`, `growth/plant.mjs` for `Turn.options`, and a new test. `dev/plant-row.mjs` stays until Phase 3, as `dev/organ-check.html` and three test files use it.
- **Uses:** `growth/drawing.mjs`, `render/organ/growth-look.mjs` and `GRASS_TUFT` of 2.1, the seed head of 2.2.
- **Scope:** a row of plants of `grass`, `grass tuft` or `stock` in the small world of `dev/growth-world.mjs`, drawn with wind, view and mouse control as today. Sliders for every value of the species in its groups, applied to living plants, with the reason shown when a value is refused; rain, a drought button, shade from above, speed, seed, number of plants. A click picks a plant: per piece pressure, served or not, health and light, and its options with their net worth and what is paid, best first. `window.__plantPage` as today. The options shown are those the engine weighs: `takeTurn` hands them out as `Turn.options`, null on a turn without a decision. The page must not call `findOptions` itself, as that moves the plant's random numbers on.
- **Must pass:** driven by a script in headless Chromium: each species grows, every control acts, the drought button wilts and rain restores, a click picks the right plant, no console error; the plants equal those of the lab at equal seeds and times, to the last digit, also while a plant is picked and read after every turn; `npm test`, fitness.

### 2.4 Shapes by values (Opus, wave 3)

- **Owns:** `growth/species/*.mjs`, `render/organ/growth-look.mjs`, tests that hold their values; for the colour of the grass's stalk also `render/organ/stem-shader.mjs`, `stem-renderer.mjs` and `part-layout.mjs`.
- **Scope:** both grasses against photos of *Poa annua*, the stock against those of GF38: stalks, angles, righting, bends, piece lengths, drawn thickness. Only values and rules; size in leaves stays as near as it can (GR39). Measure the pieces that go again within a second of being built and whether they can be seen.
- **Must pass:** the checks of 1.7 for the stock and both grasses; pictures before and after from side, 40 degrees and above; `npm test`, fitness.

- **From wave 1:**
  - The stalk of the seed head is brownish and the head green; in the photos both are green. The stems' colours become a part of the `PartShape`; the stock and the old species are drawn as before, to the pixel.
  - The grass is drawn at 0.7 of the full leaf, so its blades are 3.9 mm across from above; 5.7 mm (GR41) is the nominal width at full size. Narrowing keeps the depth of the channel, which so looks steeper.
  - `colourAge` of the grass, 100 P, has not been judged with the real seed head.

**Carry-over:** the world keeps the old engine, so old and new looks stand side by side until Phase 3, which removes `SPECIES_LOOK`, `dev/plant-row.mjs` and the old call paths.

**For the user at the gate:** the page, and pictures of both species.

## Phase 3: The meadow

At the end Glade runs on the new engine alone and the old one is gone. Expect it to fall behind real time in a full, growing meadow until Phase 5: the prototype took 40 to 58 ms for a step that stands for 16.7 ms.

**Packages:** 3.1 ground, shared water and seeds (Opus), 3.2 values, presets and panel (Sonnet), 3.3 world, renderer and bench on the new engine (Opus, after both), 3.4 the old engine goes (Sonnet, last), 3.5 the two grasses side by side (Sonnet, after 3.3): a switch in the panel between `plain` and `tuft` (GR33), and pictures of both from above with the same seeds and foot path, with leaves drawn and time per step.

**Must hold:** two equal plants on scarce ground drink the same whoever comes first, and at strengths 6 and 4 they drink 60 and 40% (GR15); water and energy balance after every step; no import of the old engine is left, and every removed test is named with its reason.

**From Phase 1**
- Poor ground: many plants keep a few bare tips for good; see gate D in the outcomes of Phase 1 for a possible cure.
- The share of the ground: plans look at the pressure, not at `Around.soil.share`; where the share binds while the pressure is fine (hardly ever in the lab), a flower can take the water of the only leaf, again and again. Look at it with the real ground, together with the crowds that still do not settle in very poor ground. With the ear's stalk one of 60 crowds still changed after 240 s (a single grass losing and regrowing a leaf, rain 0.01, at most 0.02 per cell, seeds from 1), none after 420 s.

**From Phase 2**
- Seed heads need a canvas with `antialias: true`, as the world has; `dev/organ-bench.html` has none, so its picture of them flickers and is no measure.
- Measure the seed heads (237 triangles each) and the records of `growth/drawing.mjs` with a full meadow.
- A plant's records are written only right after its turn; the picture runs one turn behind.
- The records of `growth/drawing.mjs` count births from the plant's last turn, so a resting plant too is written anew on every turn, while `render/field.mjs` today keeps the records of resting plants. Smallest hook: a predicate in `growth/drawing.mjs` that says whether a turn changed anything drawn, so that the field only ages the births (3.3, or Phase 5). Measured in crowds (us per plant and turn, before `18f608d` made the writing about 30% cheaper): a turn 52 to 95 while growing and 11 to 13 once 9 of 10 plants rest (the tuft still 88, it rests on 15% of its turns), drawing 4 to 7 either way. A record can stay if every part has `before === after`, nothing wilts or fades and all have finished lengthening; then only the births move, by `dt / build_s`, or the pose clock runs on above 0. It affects how groups are split.
- Sliders for species values come from `growth/species-values.mjs` (`valueControls`, `withValues`), which 3.2 can use as it is.
- 3.4 is not "delete `engine/` and `sim/`": `growth/` uses `engine/blade.mjs`, `engine/light.mjs` and `sim/rng.mjs`, and takes the record sizes and `fadeAt` from `engine/pose.mjs` and `engine/pose-parts.mjs`, which `render/organ/` re-exports. Move those first.
- No test grows `grass tuft` in a crowd. With it in place of the grass, the crowd in poor ground (rain 0.0075, at most 0.04 per cell, seeds from 601) fails; look at it if the user keeps the tuft.

**For the grill**
- Is the slow version merged to `main` at once, or kept on a branch until Phase 5?
- How do plants that take turns share a cell fairly? Proposal: all plants of a round share what the cell held when the round began.
- What does a founding seedling hold, and which values does the panel show?
- Do walking and standing stay as two sets of values per species?

**For the user at the gate:** whether `plain` and `tuft` can be told apart in the arena, and which one stays; the other goes, with the switch (GR33). As the tuft grows nearly twice the leaves, say whether a difference comes from the shape or from the number of leaves. Glade in Electron with a short foot path, and videos rendered at true speed. `BRIEF.md` and `CLAUDE.md` then describe the new model.

## Phase 4: Tuning

At the end the values are right for single plants and for the meadow. Only values change; if a target proves out of reach, the cause goes to the user.

**Packages:** 4.1 a lab that measures the meadow against the targets (Sonnet), 4.2 energy and height of the plants (Opus, after 4.1), 4.3 the mix and the presets (Opus, after 4.2).

**Must hold:** first find what limits a target, then tune it; no value sits on an edge where a small change breaks the plants.

**From Phase 2**
- The stock has 2.7 stems and 2.2 flowers per blooming stem at 60 s; GF38 aimed at 4 to 5 and 3 to 7. Today's costs pay for about 3 stems, and in some plants the ring is one-sided. Cheaper stems alone make it tall: 26 cm at a quarter of the resistance.
- Pieces that go again within a second of being built: 6.7% in the grass, 7.0% in the tuft, 10.8% in the stock. Each shows for about 2 s. In the grasses one cannot see it; in the stock a bare shoot of up to 32 mm comes and goes, plain from the side and faint from above.

**For the grill:** the targets for
- income against upkeep of a settled plant (prototype 3 to 4 times),
- height in a crowd against alone (prototype 23% taller for the stock, less than half of it because of light),
- the share of flowering plants against the slider,
- how full the meadow is compared with today's,
- what a walking foot leaves behind, and for how long.

**From Phase 1**
- Organs built in one turn are judged alone, so 2 leaves in 40 grasses still wither in wet ground; after 6 s dry plants have dropped up to half their pieces on purpose, as the averaged price of water has risen by then (at 4 s hardly any); a plant whose seeds use up just its surplus never rests.
- Formulas kept as in the prototype: whether a leaf photosynthesises compares values only, while its worth also divides energy and water by their own discount rates, so the two can disagree; the benefit of a flower is not scaled by the price of energy, so plentiful energy makes flowers cheap; a ring is discounted at the rate of water. The ranges in the checks of a species are a first judgement and may be widened.

**For the user at the gate:** videos and pictures of both modes, and the table of targets.

## Phase 5: Speed

At the end the meadow runs in real time. Time first, then skip needless work; lower quality is the last resort. Today's step takes 4.7 ms on average and 13.6 in its slowest 5 s, as a reference and not a target.

**Packages:** 5.1 where the time goes (Opus), 5.2 skipping work that need not be done (Opus, after 5.1), 5.3 chance against always the best, the comparison the user asked for (Sonnet, after 5.2). More follow from 5.1 if needed.

**Possible concession** (the user, GR26): full shade from birth instead of shade that grows with the organ. It changes the growth, so it goes to the user first.

**Must hold:** shortcuts leave the growth exactly the same.

**For the grill:** which costs are worth attacking, once 5.1 has measured them, so the grill continues after that package; what the comparison of 5.3 should decide.

**From Phase 1**
- Rest by area (`boundTiles` and `changedSince` of `engine/light.mjs` know where the light map changed) is probably the largest gain; then: a resting turn still reads all light and works out six supplies, `serveWater` solves the whole network once per organ in a shortage, a plan that cannot pay in full light could skip the light map, maps keyed by piece could be arrays.

**For the user at the gate:** times before and after, frame rate in Electron on the RTX 4070, and what to give up if it is still too slow (such as fewer decisions per second or shorter plans).

## Phase 6: Energy along the stem

A trial (GR9). It stays only if the user sees a gain.

**Packages:** 6.1 plans that count what energy loses on its way (Opus), 6.2 pictures and numbers at several resistances (Opus, after 6.1).

**Must hold:** at resistance 0 nothing changes. The prototype's result (18.6 leaves and 2.5 flowers instead of 11.9 and 5.7) is no verdict, as its plans did not know of the losses.

**For the grill:** what would count as a gain, and in which scenes to look for it.

**For the user at the gate:** keep it, or take it out with its code.

## Deferred (not in this roadmap)

- **Stems that thicken** (GR5), and stores of water or energy in stems.
- **Seedlings that differ slightly** from their parents, later perhaps drift over generations (`glade-rework.md`).
- **How seeds scatter,** as a value of the species (`glade-rework.md`).
- **A plant's memory** of past conditions, for bloom.
- **Carried over from `GF`,** in full in its roadmap: falling petals, tuning in the arena, a seeding burst at each footfall, light shaped by music, painted textures (not to be raised before early January 2027), wind gusts and hand-driven wind.
- **The simulator itself:** two faults found in its `Affect.cs` (interest rate looked up by list position, recipe cost counted once too often) are the user's to fix there.

## Outcomes

### Phase 1 (2027-01-01, `41c16b1` to `2c5d1f0`, 695 tests)

- **Wave 1:** 1.1 `41c16b1`. **Wave 2:** 1.2 `8379920`, 1.3 `3835bd9`, 1.4 `8d34018`; 618 tests pass.
- **Wave 3:** 1.5 `d96960e`, 1.6 `1bfd0b8`. **Wave 4:** 1.7 `cfb38ca`; 666 tests pass, 2 todo.
- **Thirst in wet ground:** the prototype and 1.5 checked an option only for the water pressure at its own piece, so new organs could dry out standing ones; one grass in 40 built and lost the same leaf for ever. Measured both ways in the lab; the stricter rule went in (every served piece keeps the least pressure). It ends the loop; the stock has 4.6 flowers and 2.5 rings at 60 s instead of 6.0 and 3.0, whatever the margins: plants no longer overshoot, so water is less dear and a third ring pays less often. Nothing in a ring's worth counts what it would let the plant build: for Phase 4.
- **Settled by 180 s, not by 60 s (the user's decision at the gate):** 23 of 40 grasses and 39 of 40 stocks are identical at 60 and 240 s, as a shaded low leaf goes when the averaged prices of GR11 arrive; the last change is at 108 s. The prototype's 20 of 20 came from its rest rule, which ignored the averaged prices; without that rule it has 10 of 20.
- **Rest (1.7)** is exact: a plant rests while all its last idle decision went by is unchanged. One number counts the changes of the whole light map, so in a meadow any growth wakes every plant: Phase 3 or 5 needs changes per tile.
- **Gate A, round 1:** four defects. Fixed: an organ not built yet now counts at the water price it will cause, and spare water is judged as if every leaf photosynthesised (`2b0a997`); a drought no longer drops a ring each turn (`7e40579`); tests for five unguarded rules (`b5dff38`). 682 tests pass, 1 todo; 23 of 40 grasses and 39 of 40 stocks are identical at 60 and 240 s, and mixed crowds on wet ground come to rest.
- **Gate A, round 2:** two defects, both fixed. A plant without organs spread its store over many leaves, finished none and died in wet ground: it now pays for one leaf at a time (`f136a36`). What could still grow at averaged prices was judged at the water pressure of the moment, so sudden dry ground cost healthy bare stems: it is now judged as if the ground were full, as GR11 asks (`05941a8`).
- **Gate A, round 3:** three defects, all fixed. In poor ground plants built and lost the same leaves for ever, as their own drinking dried the ground after a build: what may be built is now judged as if the ground held three quarters of its water. A ring is judged as if the ground were full, and built only if it pays both ways (`fb5ee5b`, `8653732`). A look at other ground no longer changes the pressures of the plant (`0895ead`). Plants and crowds now come to rest in poor ground too, and only 3 of 60 stocks die of 10 s dry.
- **Gate A, round 4:** one defect, and the stop after four rounds: brought to the user, who chose the small fix over a general brake (a place that lost a leaf stays closed for a while). In very poor shared ground a plant bought a leaf at the water price of the ground as it is, which then dried: what is not built yet now counts at the price of the dried ground (`8d4aca3`). Of 80 crowds in poor ground 26 never settled before, 5 after.
- **Gate B, structure:** no defect. Done without any change of behaviour (equal to the last digit over 129,600 turns): all that a decision reads of the ground is worked out once per turn in `growth/outlook.mjs`, each rule about organs stands once, the small world of the lab is `dev/growth-world.mjs`, tests share their helpers (`9fbc5d4` to `52b3640`). The script for such comparisons: build 60 random worlds, hash every state and turn.
- **Gate C, leaner:** no defect. The second search for options runs only before a drop, and organs are listed without small arrays (`1e6111d`): a growing plant takes 63 instead of 86 us per turn, a settled one that decides 37 instead of 55, in a crowd 40 instead of 65, with equal behaviour.
- **Gate D, final check:** one small defect, left for Phase 3: in steadily poor ground (wetness below about 0.53) half the plants keep some bare tips for good, 3 to 7% of their upkeep, as what could still grow on them is judged in full ground (GR11) while nothing pays there in the ground as it is. Possible cure: judge it by an averaged pressure of the ground, kept beside the usual prices. Two simpler ones broke other rules. A test now holds how near the averaged prices must be to count as arrived.
- **Fixers:** thirst rule, my choice Opus, script Opus (substance 0.01, reach 0.81): right at the first try. Prices and spare water, both Opus (0.64, 0.94): right. Bare plants and stems, both Opus (0.03, 0.90): right. Poor ground, both Opus (0.01, 0.92): right, with a new ring loop, reported by itself; that one mine Sonnet, script Opus (0.01, 0.83), Sonnet used: right. Water price of dried ground, mine Sonnet, script Opus (0.01, 0.87), Sonnet used: right. Structure, both Opus (0.47, 0.98): right. Rings, mine Sonnet, script Opus (0.00, 0.78), Sonnet used: right.
- **New against the prototype:** bare pieces get what water the organs leave in a shortage; the supply counts organs only and what the roots use, 1 to 2% above the prototype's.

### Phase 2 (2027-01-02, `01ca120` to `0ea691e`, 727 tests)

- **Wave 1:** 2.1 `c1d60f3`, 2.2 `20bac60`. **Wave 2:** 2.3 `42550e8`, with `Turn.options` in `fc5609d`. **Wave 3:** 2.4 `de2179b`, `21a6321`. Decisions of the grill: GR33 to GR44.
- **The user's verdict (2027-01-02):** the plants on the page look good; merged as they are.
- **At the merge:** `npm test` 727 pass, fitness 0 violations, its own tests 16 pass, 39 checks of the page in Chromium pass. Package pytest 243 and organ bake pytest 50 pass at `5cecf45`, no Python changed since.
- **Gate A, correctness:** round 1 found three small faults of the plant page, fixed in `4ba5687`. Round 2 was cut off when a test took 24 GB (fixed in `aebc39b`), was run again and found no defect. Its three findings were gaps in the tests, closed in `474cc0c`: 16 breaks on purpose each fail a test now. Not covered: how the seed heads keep thin parts visible from far (`v_cover`), which only the GPU works out.
- **Gate B, structure:** sound, no defect. Done: the species sliders moved to `growth/species-values.mjs`, the ranges of the page's controls stand once and bind `set()` too (`812917f`); the leaf bake is described by its area factor, the least drawn width stands once (`3a5c315`). 24 pictures of the page equal the base to the pixel. Left out: a module for the page's readout text.
- **GR41 in other words:** blades are drawn with the area that the engine counts. By that measure the stock's leaf is 13.95 mm wide; across its widest place it shows about 11 mm.
- **Gate C, leaner:** no defect. A plant's records are written in one pass instead of two (`18f608d`): `appendDrawing` takes 2.5 to 3.0 us instead of 3.8 to 4.3, with equal records over 120 s of three crowds and equal pictures. Fixer: mine Sonnet, script Opus (0.02, 0.83), Sonnet used: right.
- **Gate D, final check:** no defect. Fixed: `set()` and `restart()` of the page check every control, and one test no longer compares whole plants with `deepEqual`. Fixer: Sonnet, without asking the script; right.
- **Fixers of gate B:** mine Sonnet for both, script Opus for both (substance 0.02 and 0.03, reach 0.98 and 0.96), Sonnet used: right.
- **Fixers:** the memory fix and the test gaps went to Sonnet (the script said `opus` for reach and `judge`); both were right the first time.

**Base of Phase 3:** the commit on `main` that adds this line; its code is that of `0ea691e`.

One subsection per phase: commit ids, test results, decisions, lessons, and the next phase's base commit.
