# Glade flowering roadmap (GF)

Load the `orchestrate` skill before any implementation work. The user names the phase to run.

**Roadmap ID:** `GF`. Scope: a first flowering species, Virginia stock, that lives by the economy of the grass and shares the meadow with it. It is the template for flowering species, as the grass is for the others. Decisions are numbered `GF1`, `GF2` and so on.

**Status (2026-12-30):** complete, all 5 phases done. Followed by `GR`, the rework of the growth engine.

**Sources:**
- `BRIEF.md` in this folder is the source of truth for behaviour.
- **Photo of the plant:** `/home/david-james/Downloads/IMG_20230430_112222.jpg`, taken on the coast of southern Albania. Most likely *Malcolmia maritima*; the lookalike *M. flexuosa* cannot be excluded without ripe pods, which makes no difference here.
- **One-plant simulation:** `/home/david-james/Desktop/CoBeART/implementation/glade/flowering_simulation/one_plant.mjs` (local, gitignored, so read it by absolute path from a worktree). Throwaway: no water, no neighbours, no geometry. `run('derived')` holds the formulas behind GF5 to GF7.
- **Prototype of Phase 2:** `/home/david-james/Desktop/CoBeART/implementation/glade/flowering_prototype/` (local, gitignored): a throwaway copy of the world with the flowering species in it, the tools that measured it, and `FINDINGS.md`. It shows the formulas; its code is not to be copied as it stands.
- **Completed roadmaps**, local, in `implementation/glade/archive/`: `METABOLISM_ROADMAP.md` (`GM`, the economy; its Phase 4, tuning, waits for the arena), `ENGINE_ROADMAP.md` (`GE`), `GRASS_ROADMAP.md` (`GG`), `PLANTS_ROADMAP.md` (`GP`), `GLADE_ROADMAP.md` (`GL`). Quote what a brief needs.

## The idea

A plant has one goal: to reproduce. Open flowers meet that need, so energy is worth what it can buy in flowers and seeds, and leaves are worth the energy they will make for them. A seedling therefore grows first, then blooms once its next leaf pays less than a flower. It stops when it carries enough flowers for its size, or when their upkeep takes all it earns. Nothing states a time, a size or a number of flowers.

## Project facts

- **Worktree base:** `.claude/settings.local.json` sets `worktree.baseRef: "head"`. An agent's worktree starts from the HEAD of the folder the orchestrator's shell is in.
- **Ports:** `3000 + 100 * phase + wp`; 3000 is the orchestrator's. Start a hub with `PORT=<port> node server.js` from `cobeart-app/` and stop it by PID.
- **Worktrees:** run `npm ci` in the worktree's `cobeart-app/` before tests or a hub. `dev/out/` is gitignored.
- **Browser checks:** use `playwright-core` from the npx cache with headless Chromium and `--ignore-gpu-blocklist`: `--use-angle=vulkan` for pictures (`gl-egl` drops the colour of whole draws at random on this machine), `--use-angle=gl-egl` for speed. For speed figures set `__NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia` and check that the GPU name is the RTX 4070; the laptop's default is Intel. Screenshots go under the repo's `.playwright-mcp/`. The user judges looks and frame rate in Electron (`npm start`). Target: Chromium only.
- **Growth fingerprint:** `/home/david-james/Desktop/CoBeART/implementation/glade/flowering_tools/growth.sh <glade folder> <out file>` runs 46 glades, 40 of them with random settings, in 8 processes (16 s). `diff` two out files: equal means equal ground, light, plants, projects and leaf records. It reads named values only, so new engine fields change nothing, unlike `phase3_tools/fingerprint.mjs`, which hashes every key.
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
- **GF11 The economy decides what goes without water.** In a shortage every leaf and flower drinks in the order of its worth per water, instead of the youngest leaf first; stem pieces too (GF27). The flowering species from the start, the grass from Phase 5.
- **GF12 A plant survives blooming and seeding.** It dies only of shortage, as the grass does; GF27 says when.

**The plant and its look**
- **GF13 Stems grow, branch and are drawn.** The first leaves form a low tuft; stems rise from it.
- **GF14 replaced by GF29.** It let a stem make only flowers after its first one.
- **GF15 A flower is a bud that opens and then stays open** until it wilts. No pods; seeds stay invisible.
- **GF16 Flowers are drawn 2 to 3 times real size,** with a slider; leaves and stems at real size. A real flower of 2 cm covers 4 to 7 pixels.
- **GF17 Flowers shade by their drawn size,** their own plant included.
- **GF18 Colour:** each plant has a base colour in the pink range, each flower starts at random near it, and darkens towards violet with age. The centre is pale.
- **GF19 A wilting flower droops, loses colour and fades on its stem.**
- **GF20 Scripts generate leaf, stem and flower,** with the opening, as for the grass leaf. Proportions and colours follow the photo. Generated textures stand in, in the final file layout (GE19).

**Stems and choices (grill of Phase 1, 2026-12-26)**
- **GF21 A stem piece is an organ of its own, with a project of its own** (the user). Its candidates differ in direction, within what the species allows. It yields nothing itself: it is worth the leaf or flower that could grow from its site, less its upkeep, so it seeks the light for them.
- **GF22 A stem piece costs energy to build and a little energy to keep** (the user). No water in Phase 1; from Phase 2 on water too (GF27).
- **GF23 A stem piece cannot be dropped while a living leaf, flower or stem stands on it. Otherwise it is dropped once keeping it is worth less than what comes back of its cost,** by the same `recover_share` as a leaf. No rule for bare stems is needed: a bare piece is worth the best piece or branch that could still grow from it, and without one it only costs. Stems do not wilt from shortage in Phase 1; from Phase 2 on they do (GF27).
- **GF24 A site never grows again what it has lost** (the user). Leaf and flower count as one type here, a stem piece as the other. So a piece that lost its leaf grows no other leaf or flower at that site, but may still grow a further piece or a branch, which can carry one; where a piece was dropped, no new piece grows. This needs no memory: building uses a place up for good, and the other places of a piece belong to the piece and outlive its leaf or flower. On a shoot without pieces, as in the grass, the places after a leaf still go with it (GM13).
- **GF25 A place with several options keeps all of them open and values each; the first payment decides,** and the others are given up. With the choice fixed at the first offer, a tip could wait for ever on a leaf that no longer pays and never flower.

**Look (the user, 2026-12-26)**
- **GF26 Each flower is turned and tilted at random within a set tolerance,** so that plants look individual; in the photo no two face the same way. The species draws both with the plant's own randomness, and a slider sets the largest tilt. Drawn from Phase 2 on.
- **GF27 A plant tries to stay whole, and worth comes from reproduction through the network of its organs** (the user, 2026-12-26). The basis of Phase 2:
  - Every organ costs energy and water to keep, stem pieces too; roots from Phase 5.
  - A flower is worth the seeds it can make, a leaf the energy it supplies for them, a stem piece what it carries or could still carry.
  - In a shortage of water or energy, what is worth most for what it uses is served first. What gets nothing withers, stem pieces too: a bare end early, one that carries a flower late.
  - An organ is dropped on purpose only if it takes more from the rest than it gives, such as a leaf in lasting shade. Today each is judged alone at the prices of the moment as if they lasted for ever, so in a drought a plant sheds all it has.
  - Losing every leaf is not death. A plant without any lives on from its stores and grows again when that pays; no rule says when a new shoot may come. It is dead when nothing is left alive that could grow. No rule protects the last leaf.
  - Phase 1 does not build this, as it rests on the worth of reproduction. Until then a plant with stems dies with its last leaf or flower, which it may drop itself.
- **GF28 A stem piece is built at the end of its shoot or in a side shoot of its own, never below what stands already.** The engine refuses such a build with an error: the leaves above would have to leave their sheaths, and no planned species grows that way.

**Shape, shortage and seeds (grill of Phase 2, 2026-12-26)**
- **GF29 (replaced by GF38) A flower ends its stem** (the user). The tip of a stem offers a leaf, after which the stem can go on and a bud stays in the leaf's axil, or a flower, after which nothing follows. Clusters come from stems that branch below their flowers, as in the photo. Without it one stem carried a quarter to a third of a plant's flowers. No bonus for height: it put half the flowers back on one stem and delayed the first bloom to about 50 leaves.
- **GF30 Flowers seek light as leaves do** (the user), with the same light map and reading: a flower is worth its share of what is seen of it from above, by the share of its disc that is lit.
- **GF31 A stem piece costs more the further out it stands,** by the square of its place counted from the ground, up to a full size. Without it single plants reached 70 cm.
- **GF32 (replaced by GF38) A stem may branch at any of its leaves once something younger stands above,** whenever a branch pays.
- **GF33 A flower stands on a short stalk, tilted at random by up to 25 degrees around the direction of its stem,** with a slider (settles GF26). The light map takes it as level.
- **GF34 What a plant drops on purpose is judged by usual prices,** those of the last seconds smoothed over `memory_s`, so that a short drought does not strip it, and only if it is not worth keeping at the prices of the moment either (found in 2.4: after a drought plants dropped what they had just built, and walking ones never grew back). What it builds and pays follows the prices of the moment.
- **GF35 A plant wishes for seeds by the leaves it has now** (the user). A flower uses about 0.7 of the water of a full-size leaf, so in a drought flowers go before leaves without a rule for it, as in a real plant.
- **GF36 A plant is dead when its last leaf, flower and stem piece has withered.** Until then it lives from its stores and grows again when that pays. A tuft without stems dies with its last leaf.
- **GF37 Seeds are paid only from what the store holds beyond the plant's own upkeep for the next `horizon_s`,** so a plant does not die of seeding (GF12).
- **GF38 The stock grows as the real plant does** (the user, after seeing the plants of 2.5: far too many shoots, dense at the bottom, forks near the ground). Whole-plant photos (iNaturalist observations 194603467 and 194603466) show a flat tuft, one upright stem from its middle, a ring of stems that lean outward and curve up, hardly any forks, small leaves on the lower part of each stem, and flowers only at the top, one after another on short side stalks while the tip goes on. So: stems do not branch; a stem carries leaves up to a given place and from then on only flowers; a flower sits on the side of its stem, whose tip offers a further short piece with the next flower; the tip of the tuft may become the middle stem once the tuft has enough leaves, and then the tuft makes no more leaves. The cost of a piece keeps growing with the square of its place (GF31) without the old limit at place 8, and starting a stem costs extra, which sets how many there are. The user chose variant B (4 to 5 stems, leaning outward) and flowers of 3 cm, down from 5, on the slider: large flowers shade their neighbours and keep clusters small. Prototype: `implementation/glade/flowering_prototype/structure_b/`.

**Shapes and drawing (grill of Phase 3, 2026-12-27)**
- **GF39 The stock's leaves are as wide as in the photo, about 14 mm at 80 mm length, in the drawing and in the light map** (the user), as flowers are (GF17). Trial at 2.5 times the width and equal income per leaf: lone plants 17 leaves, 2.9 stems, 13 flowers instead of 26, 4.2, 12. The stock is tuned back towards 4 to 5 stems and judged again at the gate.
- **GF40 Every flower passes through a bud stage** (the user): a closed green bud grows, shows colour at its tip, then unfolds. No buds that stand for flowers to come. The time to open is a slider.
- **GF41 Colours take their hue from the photo and are brighter where it is dark** (upper stems, calyx, shaded leaves): black is no light under the projector.
- **GF42 (replaced by the share slider, GF52) A dropdown `species` in the panel picks the species of the whole meadow** and resets the glade; it starts on grass. Phase 4 replaces it.
- **GF43 Each flower drifts with age towards an end colour of its own,** between lilac and deep violet, so that an old glade stays mixed. Flowers do not die of age, so one common end colour would turn a glade violet.
- **GF44 Wilting:** stems keep their line, dry to straw and fade; flowers hang their heads; leaves droop.
- **GF45 Wind:** stems bend with the lean of their plant, more the higher they reach, and carry leaves and flowers; flowers also nod a little.
- **GF46 Withering leaves of the stock turn yellow, then straw.**
- **GF47 The petal image holds masks** (pigment, white streaks, yellow throat, outline); the shader mixes the colours. It can be repainted (GE19).
- **GF48 A stem piece is a plain tube made in the vertex shader,** without a bake, against the letter of GF20: it has nothing to paint, and there are up to 100,000 of them (orchestrator).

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
- `dropEmptyShoots` in `engine/string.mjs` strips a shoot that holds no leaf and no species symbol.
- A blade in the light map is 4 sample points (`engine/blade.mjs`), placed from its shoot, age and enclosing sheaths. A leaf's place on its shoot comes from sheath lengths; there is no stem.

Interfaces settled by the orchestrator:
- The engine knows three organ kinds by symbol: `L` leaf, `F` flower, `T` stem piece. `species.organs.leaf` is required, `flower` and `stem` are optional. `F` and `T` become engine kinds. A build makes exactly one organ.
- Until Phase 2 a flower has a constant `worth`, as a seed has (`seeds.worth`), and in a shortage the oldest leaf or flower of a shoot wilts first.
- Renderer records for stems and flowers wait for Phase 2, whose plant page is their first reader. The leaf records must be right for leaves on stems.

### 1.1 Organ types and options (Opus, wave 1)

- **Owns:** `engine/` (all), `species/grass.mjs`, `cobeart-app/test/glade-engine-*.test.js`, `glade-economy`, `glade-light`, `glade-roots`, `glade-seeds`, `glade-species-grass` tests, `cobeart-app/test/helpers/`
- **Why Opus:** organ types meet in the order within a step, the bookkeeping and the rest gate.
- **Scope:**
  - `organs.flower`: `cost` (energy of a flower of size 1), `flows: { water, upkeep }`, `worth`, `fade_s`. A leaf keeps cost 1 per size. A flower is a symbol `F` with `rank`, `size`, `azimuth`, `phase` and the engine's fields of a leaf that it needs. It uses water and energy, has no income, wilts, is dropped, fades and gives energy back as a leaf does. Its blade in the light map stays empty until 1.2.
  - Demand, water price, upkeep, stores, books and the rest gate count flowers. A living leaf or flower keeps a shoot, and a plant dies with its last one.
  - A rule may return a list of builds (GF25). Each option holds its own slot and chosen placement. At most the best option of a place is paid in a decision; the first payment gives the others up.
- **Must pass:**
  - growth fingerprint equal to the base's
  - a test species with leaves and flowers and two options per place keeps both balances after every step, over random settings and whole lives; tests show that a place can change its best option before a payment and not after
  - a comparison over random settings of plants that may rest with the same plants forced to decide at every turn: a turn rests only where the full decision would build, pay, wilt and drop nothing
  - no slot leaks: after death every slot is free
  - the step in the full standing glade at most 3% slower than the base, by the median of at least 5 alternating runs of `dev/step-bench.mjs`

### 1.2 Stem pieces: place, growth and shapes in the light map (Opus, wave 2)

- **Owns:** as 1.1
- **Uses:** 1.1
- **Scope:**
  - `T`: `length_m`, `thickness_m`, `azimuth`, `splay` (its direction in plant coordinates, not relative to the piece below), `size`, and the engine's fields. `organs.stem`: `cost`, `upkeep`, `fade_s`, `elongation_age`. It lengthens smoothly over `elongation_age`.
  - What stands after a piece on its shoot starts at that piece's end, along its direction; a side shoot starts at the point of its parent where its bracket stands, plus its `base`. A shoot without pieces is exactly as today. Leaves on a piece are not enclosed by sheaths of other pieces.
  - A flower lies in the light map as a level disc of its drawn radius (GF17), which grows as it opens. `organs.flower` gains `radius_m` and `opening_age`. Stems do not shade.
  - Blades above a growing piece follow it; projects lie where they would once all below is grown. Leaf records take the moved base.
  - Cost, upkeep and books count living pieces; a piece lives until its plant dies. Dropping and valuing them is 1.3.
- **Must pass:** the fingerprint and speed checks of 1.1; an organ on a branched stem lies within 1 mm of an independent calculation at any age, growing pieces included; adding and removing organs in mixed order returns the light map to all zeros; a flower shades its own plant's leaves by its area, and the shaded area equals the disc's within 1%.

### 1.3 Stem pieces in the economy (Opus, wave 3)

- **Owns:** as 1.1
- **Uses:** 1.1 and 1.2
- **Scope:**
  - A build may make a piece with the places it brings. The engine asks those places what they would offer, and each leaf or flower among the answers makes one option of the tip: the piece in the best of the candidate directions for that organ. Further pieces do not count (no look-ahead beyond one).
  - An option's return is the worth of that organ, from when piece and organ could both be ready, less the piece's upkeep, over the price of what is left to pay for the piece plus the organ's cost. Once the piece stands, its site chooses freely (GF25).
  - Dropping by GF23, from the end of a stem inwards, at most one piece per shoot and decision. What keeps a piece is the best of its open places at present prices, less what is left to pay for it. When a leaf or flower on a piece ends, the piece's open places stay with their projects (GF24); a shoot may then hold no leaf at all, which `offerOf` (`newestRank`) does not expect today. A dropped piece loses its places, wilts and fades, and leaves the string only when all on it has faded. The last leaf of a shoot with pieces may be dropped.
  - The rest gate covers all of this.
- **Must pass:** the checks of 1.1 with a species that has stems, flowers and branches; a piece beside a shading neighbour turns towards the light more often than chance; a bare stem is dropped piece by piece from its end once nothing worth its price can grow from it, and never a piece with something living on it; a piece that lost its leaf grows a further piece or a branch when that pays, and never a leaf or flower at the old site; where a piece was dropped, no piece grows again over whole lives; the energy that comes back is `recover_share` of the cost, limited by the room in the store.

**For the user at the gate:** nothing to look at. The orchestrator reports speed and the fingerprint.

## Phase 2: The flowering plant's life

At the end of this phase the flowering species lives in the simulation and on the page for single plants, with simple stand-in shapes. The world still shows only grass, whose growth stays bit for bit as it is.

**Targets,** from the prototype (lone watered plants, model scale, standing after 45 s, walking after 20 s; means of 10 plants). They guide the starting values; the user judges the number of flowers at the gate.

| | standing | walking |
|---|---|---|
| Leaves (0.4 of the grass's length) | 42 | 44 |
| Flowers | 9.5 | 9.5 |
| First bloom, fewest leaves | 15 | 8 |
| Highest leaf or flower, mean and most | 15 and 27 cm | 13 and 23 cm |
| Leaves and flowers left after 1.5 s without water | 20 of 43, 3 of 9 | dead |
| The same after 8 s with 0.4 of the water it asks for | 29 of 43, 5 of 9 | 17 of 45, 5 of 9 |

- Every plant bloomed, never with fewer than 6 leaves, with flower prices x0.25 to x16, seed prices x0.3 to x8, half the income, `rate_base` x0.3 to x3, both modes. GF8 asks for at least 4.
- In a meadow of flowers alone 97 to 99% of the blind seeds were lost, and a step took 23 ms standing (3670 plants) and 37 ms walking (2632), with hardly any turn at rest, as seeds are paid for all the time. WP 2.6 answers this.

**Facts:**
- A flower's worth is `flowerWorth` in `engine/reproduction.mjs` (2.3). No shipped species has a flower or a stem, only the test species do.
- `price()` gives energy a value that falls to `value_min.energy` with plenty. The need to reproduce leaves it as it is, by dividing all worths by what energy buys at most in reproduction (GF5): a flower at an unmet need is then worth its whole cost for ever, `cost + (upkeep + seed_rate * seed cost) / interest`, in energy at price 1.
- Many flower options share one return and cross 1 together, so a plant without a further rule begins several at once.
- `waterPrice` divides by what leaves and flowers could use, so a plant without any gets Infinity or NaN.
- `addFaded` and `ageOrgans` in `engine/losses.mjs` and `refreshOrgans` in `engine/pose.mjs` stop at the first living leaf or flower of a shoot, as organs of the grass end from the oldest on. That saves the grass 3 to 4% of a step. It does not hold once organs wither by worth.
- While a stem piece grows, every blade above it is placed again at each turn.

Interfaces settled by the orchestrator:

- **Which rules a plant lives by:** a species with `reproduction` lives by GF5 to GF11 and GF27 to GF37; one without, the grass, by today's rules until Phase 5. A species with `organs.flower` must state `reproduction`, and the constant `organs.flower.worth` goes. `seeds.worth` is stated only without `reproduction`.
- `species.reproduction = { wish, steepness, offset, least, seed_rate, memory_s }`: seeds per s wished for per full-size leaf of living area; the S-curve's `a`, `b` and `min` (GF6); seeds per s an open flower of size 1 can make; s over which prices are smoothed into usual ones (GF34).
- `species.decisions.leaf_size`: area in full-size leaves of the leaf the plant wants energy for per phyllochron. Required; the grass states 1.
- `species.organs.stem = { cost, flows: { water, upkeep }, fade_s, elongation_age }`, with `flows` as for a flower. `flows.water` is above 0, and a species with stems needs `reproduction` (structure review).
- `F` gains `splay` (rad from vertical; with `azimuth` the direction its axis faces, in plant coordinates), `turn` (rad about that axis) and `stalk_m` (length of the stalk along the axis, from the place the flower grows at). The disc in the light map lies level at the end of the stalk.
- A stem piece has no slot and no blade; it takes part in the order in which organs are served through a list of living organs, not through the light map.
- `species/stock.mjs` exports `STOCK_VALUES`, `STOCK_RATES` (`walking`, `standing`), `stockDefaults()`, `createStock(values)`, with the meaning the grass's exports have.

### 2.1 One meaning each, and the flower's stalk (Opus, wave 1)

- **Owns:** `engine/` (all), `species/grass.mjs`, `cobeart-app/test/glade-engine-*.test.js`, `glade-economy`, `glade-light`, `glade-roots`, `glade-seeds`, `glade-species-grass`, `glade-species-page` tests, `cobeart-app/test/helpers/`
- **Why Opus:** definitions that must agree are merged without the grass changing in any bit.
- **Scope,** behaviour kept except where a new field says otherwise:
  - One definition each of a living shoot and a living plant. Today the index (two mirrored conditions), `retire`, `mayDrop` and `hasLivingPiece` each have their own. The index links its shoot `s` to the `Shoot`, filled only for plants with flowers or stems.
  - `index.stemSize` counts living pieces wherever the leaf area is counted, also in `indexOrgans`.
  - `Project.organ` splits into `builds` (what is built: its price and kind) and `serves` (the leaf or flower it is valued by; the same object where they agree).
  - `organs.stem.flows`, and one function for the present value of keeping a stem piece, used by the stem options and by the dropping of pieces. Stem pieces use their water: it enters steady, full and demanded water and the books, and is paid before the leaves' and flowers' for now (2.3 sets the order).
  - The new fields of `F` with their checks, and the disc at the end of the stalk.
- **Must pass:**
  - growth fingerprint equal to the base's; step at most 3% slower (median of at least 8 alternating runs)
  - both balances after every step for the test species with stems, over random settings and whole lives, with stem water above 0
  - after every step, the index's leaf area, flower size and stem size equal sums taken over the string by a check of its own
  - a tilted flower's disc lies within 1 mm of an independent calculation, on a branched and growing stem

### 2.2 Stand-in shapes on the plant page (Sonnet, wave 2)

- **Owns:** new `engine/pose-parts.mjs`, new `render/organ/part-*.mjs`, `dev/plant.html`, `dev/plant-row.mjs`, `dev/plant-view.mjs`, `cobeart-app/test/glade-species-page.test.js`, new `cobeart-app/test/glade-part-*.test.js`
- **Uses:** 2.1 (`F` with `splay`, `turn`, `stalk_m`), `pieceAt` and `standOf` in `engine/stems.mjs`, the interpolation between steps of `engine/pose.mjs`, `GLSL_WIND`
- **Scope:**
  - Records for stem pieces and flowers, in a layout of their own; the leaf layout and `engine/pose.mjs` stay. A stem record holds base, direction, present length, thickness and fade; a flower record the end of its stalk, axis, turn, radius as opened, stalk, health and fade. Ends move smoothly between two engine steps, and a flower or leaf stays on the end of its piece.
  - A plain renderer for them: a stem as a thin tube or camera-facing strip, a flower as four flat petals with a pale centre and its stalk, pink, greying as it wilts. Both take part in the depth test with the leaves and fade as leaves do. Wind may be left out for them; then the page's wind stays off for such species. No bakes, no textures (Phase 3).
  - The page can show more than one species: a list of `{ name, values, rates, defaults, create }`, holding only the grass for now, with a choice on the page and through `set('species', name)`; a change starts the row again, and sliders, preset buttons and title follow. The readout counts flowers and stem pieces where a species has them.
- **Must pass:** the records of a test species with branched stems agree within 1 mm with `standOf` and `pieceAt` at several times between steps; one record per organ, living or fading, none after it is gone; a screenshot in headless Chromium of the page with a temporary test species (kept in the scratchpad, not committed) shows stems joined to leaves and flowers, from above and oblique, without errors in the console; the page with the grass looks and reads as before; in that screenshot's view the pixel where the check projects each flower's centre, and the middle of each stem piece not hidden, has that part's colour.

### 2.3 Reproduction and blind seeds (Opus, wave 2)

- **Owns:** `engine/` except `pose-parts.mjs`, `species/grass.mjs`, `sim/seeding.mjs`, `sim/step.mjs`, `cobeart-app/test/glade-engine-*.test.js`, `glade-economy`, `glade-light`, `glade-roots`, `glade-seeds`, `glade-step`, `glade-species-grass` tests, `cobeart-app/test/helpers/`
- **Uses:** 2.1
- **Why Opus:** a new input of every decision, which the rest gate must see.
- **Scope,** for species with `reproduction`:
  - **Need** (GF6, GF35): `x = seed_rate * (size of the other flowers) / (wish * leaf area)`; `need(x) = least + (1 - least) * (1 + exp(-offset)) / (1 + exp(steepness * x - offset))`, 1 at `x = 0`. Other flowers are the living ones and those begun (paid above 0), not the one judged. Without living leaves the need is `least`.
  - **Worth of a flower,** discounted from when it could stand: `need(x) * lit * (cost + (upkeep + seed_rate * C) / energy interest) * size`, less `perEnergy * (upkeep + seed_rate * C) * size`, its water and what it takes from the plant's own leaves. `C` is the whole cost of a seed. `lit` is the share of its disc that is lit in the map, its own shade left out (GF30). The upkeep is taken off once.
  - Building, keeping (`dropOrgans`) and stem options use this one worth. Candidates for a flower are compared by the light they would catch less what they take.
  - At most one new flower or stem piece for a flower begins per decision, the one with the best return.
  - **Seeds** (GF9, GF37): a seed is paid only while a flower is open, at most `C * seed_rate * open flower size` per s, and only from what the store holds beyond the plant's upkeep for `horizon_s`. It needs no worth of its own. A flower is open once `opening_age` has passed. A started seed waits while none is open.
  - **Blind seeds** (GF10): `sow` tries one place; a seed that finds no room or leaves the arena is lost with its energy, which is booked. The grass's seeds stay as they are.
  - `decisions.leaf_size` in the energy demand.
  - The rest gate watches the need and all other new inputs, or the report says why not.
- **Must pass:**
  - growth fingerprint equal; step at most 3% slower
  - both balances over random settings and whole lives, in the plant and in the whole glade with lost seeds counted
  - the rest comparison of 1.1 with the new species kind
  - tests against independent numbers for `need` and the worth of a flower; a test that fails if the upkeep is taken twice
  - no plant without an open flower ever pays for a seed; a plant left with an empty income never falls short of upkeep because of a seed it paid for
  - lone watered plants of the test species bloom with at least 4 leaves, all of them, over flower and seed prices x0.25 to x8

### 2.4 Shortage by worth, withering stems and life without leaves (Opus, wave 3)

- **Owns:** as 2.3, without `sim/`
- **Uses:** 2.1, 2.3
- **Why Opus:** the order in which organs are served meets withering, death and the bookkeeping.
- **Scope,** for species with `reproduction`:
  - **Usual prices** (GF34): value and interest of water and energy, smoothed over `memory_s`, or over the plant's age while that is shorter. `dropOrgans` and `dropPieces` judge by them.
  - **Who is served first** (GF11, GF27): in a shortage of water, organs are served by worth per water at usual prices; in one of energy, by worth per energy of upkeep. A leaf counts its income at the light it would catch full grown, a flower its share of the need, a stem piece the most of what it could still grow and of what stands on it, so that it comes before the first organ it carries. The order is reckoned only in a turn with a shortage. Photosynthesis takes the same order when water for it is short.
  - **Withering:** each organ loses health by the share it missed itself, water over `water.wilt_s` and energy over `energy.wilt_s`, stem pieces too, which gain `health`. An organ at 0 dies. A piece at 0 dies once nothing living stands on it, so none is left in the air. Missed upkeep is no longer spread evenly.
  - Every leaf and flower is judged for dropping, not only the oldest of a shoot. One on a growing piece is judged by the light it takes from the plant's own leaves where it will stand, not where it is now, or a plant drops what it just built. No rule protects the last leaf (GF27).
  - **Death** (GF36): no living leaf, flower or stem piece. A plant without leaves pays water and energy for its pieces, keeps their places, is asked what it would grow, and grows again when that pays. `waterPrice` stays finite.
  - `addFaded`, `ageOrgans` and `refreshOrgans` no longer stop at the first living organ for these species, and still do for the grass.
- **Must pass:**
  - growth fingerprint equal; step at most 3% slower
  - both balances and the rest comparison as in 2.3, with droughts of random depth and length; no NaN or Infinity in prices or stores
  - in a shortage no organ goes without while one worth less per unit is served, checked by an independent ordering
  - a plant stripped of all leaves by a drought, with stem pieces alive and energy left, grows leaves again once water returns; one without pieces is dead
  - bare ends wither before pieces that carry something; never does a living organ stand on a dead piece
  - a 1 s gap in the water costs a grown test plant less than half its leaves

### 2.5 The species and its page (Opus, wave 4)

- **Owns:** new `species/stock.mjs`, new `cobeart-app/test/glade-species-stock.test.js`, `dev/plant.html`, `dev/plant-row.mjs`, `cobeart-app/test/glade-species-page.test.js`
- **Uses:** all before
- **Why Opus:** the values must meet the targets without rules or caps that force them.
- **Scope:**
  - The rules (GF13, GF29, GF31 to GF33). Tuft: the next leaf at the tip, a stem from the axil of each leaf that has at least `tuft_leaves` younger ones. Stem: a piece whose end offers a leaf, with its bud and the next tip, or a flower. Bud: a side stem once something younger stands above. Angles and sizes as in the prototype's `species/stock.mjs`, with leaves narrow and small.
  - Values with units, ranges and descriptions as in `species/grass.mjs`, in groups, and rates for `walking` and `standing`. Starting values: those of the prototype, adjusted to the targets where the real engine differs.
  - **From 2.4,** measured with a port of the prototype's species (`/tmp/claude-1000/s/712487841128/scratchpad/wp24/`): lone plants end at 36 leaves and 8 flowers standing, 41 and 9 walking. Without water a standing plant has 56% of its leaves and 65% of its flowers after 1 s, 40 and 44% after 1.5 s, 25 and 17% after 2 s. With a flower's water at 1.0 of a leaf's instead of 0.7 flowers go clearly first, but a plant carries 7. Walking plants lose more than half their leaves in a 1 s gap. A drought costs many tufts their tip, as it goes with the newest leaf (GF24); they regrow from stems only.
  - Stem pieces use water (GF27); the prototype had none. Start near 0.0002 per s standing and 0.002 walking for a full piece.
  - On the page: a seed of such a species has no return, so its state comes from `seedWaitsFor`; the state of the plant counts flowers and stem pieces, not leaves alone; stand-in petals wide enough to touch each other; the species in the list; its need to reproduce and what a flower is worth now, usual prices, and the reason why a seed waits.
- **Must pass:** tests, over 10 seeds and both modes: every lone watered plant blooms, none with fewer than 6 leaves; leaves, flowers and mean height within 25% of the targets; no stem carries more than one flower at its end; in a drought the share of flowers left falls below the share of leaves left; the sweep of prices above with at least 4 leaves; two plants of one seed are equal. The report names each target missed, with numbers. Screenshots of 6 plants per mode, from the side and above.

### 2.6 Speed (Opus, wave 5)

- **Owns:** `engine/`, `sim/`, `dev/step-bench.mjs`, their tests
- **Uses:** all before
- **Scope:** `dev/step-bench.mjs` gains the species as an option. Then avoid needless work in a meadow of flowers alone (the user: tricks that skip work, no cut in quality), first among plants that do nothing but pay for seeds, which should rest, and blades placed again while a piece grows. Aim: 8 ms or less per step in the full standing meadow of flowers.
- **From 2.5:** `species/stock.mjs` is committed; standing `root_uptake` is 0.0625, above the grass's 0.055, and has been judged on lone plants only.
- **From 2.4:** a turn of a flowering plant that could rest also runs `wouldDrop`, which has not been timed.
- **From 2.3:** a plant holds one seed at a time and pays once per turn, so a walking plant makes about 3 seeds per s where its flowers allow 5, though they are valued at the full pace. Whatever pays for seeds in a resting plant should carry the unused pace over to the next seed.
- **Must pass:** growth fingerprint equal and the grass no slower; the rest comparison; lone flowering plants grow the same, and what a saving changes is named with numbers; profile before and after in the report. An aim missed is reported, not forced.

**For the user at the gate:** single plants on the plant page, in both modes. Structure and number of flowers are the question, not looks.

- **Result of 2.6:** the full standing meadow of flowers takes 5.9 ms per step (17.4 before), as four of five turns rest while they pay for seeds. While it fills the slowest 5 s take 23 ms, and walking takes 22 ms, both far above the aim of 8: there most turns really build or drop something, at about 0.1 ms each. In the walking meadow 40 to 60% of turns build and 40% drop, a churn of values or rules, to be looked at again with the structure of 2.7. `node dev/step-bench.mjs [grass|stock] [standing|walking]`. A plant now carries the unused pace of its seeds over (walking 77 seeds in 20 s instead of 59).

### 2.7 The stock's real structure (Opus, wave 6)

- **Owns:** `species/stock.mjs`, `dev/plant-row.mjs`, `dev/plant.html`, `test/glade-species-stock.test.js`, `test/glade-species-page.test.js`. Engine changes are not expected: the prototype needed none.
- **Uses:** the engine as 2.6 leaves it.
- **Scope:** GF38 as rules and named slider values, without the prototype's switches or leftovers (`B`'s side stems, `K` and all code only they use go). The user wants 3 to 7 flowers on a stem that blooms. In the prototype that came from two values, not from new rules: a flower is half of today's in cost, upkeep, water and seeds (so a plant builds more of them for the same wish), and a spike piece pays for its short length, 0.25 of the height cost of a full piece; together 4 flowers per blooming stem, 5 to 6 on the fullest, 11 per plant (line 4 of `v8.txt`; its settings go before those named next where they differ, among them start 0.15, `flower_mm` 25, spike pieces 12 mm, stalks 18 mm). A flower organ drawn as a whole cluster is the fallback only. Values from the prototype's variant B: leaves up to place 4, flowers from place 4, start of a stem 0.12 and spike piece 0.02 of the old full piece, spike pieces 14 mm, stalks 16 mm at about 55 degrees, stems leaning 75 degrees at first and righting by 0.7 per piece. Then tune: fewer stems without a flower (about one in four in the prototype), and flowers before leaves in a drought as in 2.5, by values and not by new rules.
- **Must pass:** over 40 lone plants per mode: no forks; 4 to 6 stems from the base; 10 or more flowers, 3 to 7 on most blooming stems and 4 on average; every flower at place 4 or higher; top at most 25 cm on average and no plant above 40; every plant in bloom; drought results reported beside those of 2.5. The grass's growth fingerprint unchanged, all tests, fitness, and the step times of 2.6's bench reported again.

- **Result of 2.7** (40 plants, standing / walking): 26.9 / 25.9 leaves, 12.3 / 12.8 flowers, 4.5 / 4.3 stems of which 1.2 / 1.4 without a flower, 3.7 / 4.5 flowers per blooming stem, top 21 / 22 cm on average and 26 / 30 at most, first bloom 4.3 / 2.1 s. Meadow step 3.0 / 8.2 ms, slowest 5 s 8.0 / 11.2 ms. Left of leaves / flowers: standing 92 / 68% after 1 s without water, 86 / 44% after 1.5 s; walking 69 / 48% after 1 s, dead at 1.5 s.
- **Left as it is (the user, 2026-12-26; see Deferred):** a stem that loses all its flowers in a drought never blooms again, as its bare end is dropped with its tip (GF24); `memory_s` 30 instead of 15 makes that rare up to 1.5 s without water (18 of 132 stems), not from 2 s on (90 of 132).
- **Open for Phase 4, from the review:** a seed keeps the cost of its first payment, and the first leaf of a stock seedling follows the slider `leaf_mm`. Where that is raised while a cheap seed is under way (`seed_store` below about 0.49), `createPlant` refuses the seedling and the glade stops with an error. Out of reach until the world sows the stock; then `sow` should count such a seed as lost, with its energy booked.
- **Open for Phase 4:** plants with much less light stay tufts without flowers (at half the leaf income 14 of 20 standing, 16 of 20 walking), against GF8. The sweep of prices in `glade-species-stock.test.js` was narrowed for it (income x0.9 instead of x0.5, `rate_base` x0.3 and x0.7 instead of x0.3 and x3).

## Phase 3: Shapes and drawing

At the end of this phase the world can show a meadow of flowers alone, drawn after the photo, with wind.

**Facts (2026-12-27):**
- Full standing meadow of flowers at 60 s: 3673 plants, 68,000 leaves, 34,000 flowers, 99,000 stem pieces; walking at 20 s: 2669, 45,000, 18,000, 52,000. The arena is 6 x 6 m on about 1050 px, so a pixel is about 6 mm and a flower about 4 px.
- `flower_mm` already sets the drawn size and the light map (GF16, GF17), so no work is left there.
- `engine/pose-parts.mjs` writes the parts of the plant page anew every frame for one moment. The world needs records that live from one step of a plant to the next, as those of the leaves do (GM36).
- The leaf shader takes the height at which a leaf rides on its plant's lean from its sheath alone, not from `i_base.z`: right for grass, wrong on stems.
- `bladePoints` has one width for all species, and what a leaf catches is divided by `fullLeafArea`.
- The photo: four petals, narrow at the base, broad and slightly notched at the end, two and two a little closer together; white streaks around a yellow-green throat, fine darker veins; a long calyx tube, green in the bud and reddish later; the disc stands across the tube. Stems green, darker towards the top. Leaves widest in the outer half, narrowed to a short stalk, few small teeth, mid green; old ones yellow.

Interfaces settled by the orchestrator:
- `species.organs.leaf.reference.area_factor`: visible area of a blade over that of a grass blade of the same length; the grass states 1. `bladePoints` multiplies its areas by it and `fullLeafArea` too, so that light stays a share and `leaf_income` keeps its meaning.
- `species.organs.flower.opening_age` (exists) and `colour_age` (new, P: age at which a flower has its end colour; the engine never reads it). `STOCK_VALUES` gains `opening_age` (default 3) and `colour_age` (default 120), group shape.
- Assets, all under `assets/organs/`: `stock_leaf.vat.glb` with the blocks and reference length of `grass_leaf.vat.glb` (species `stock_leaf`, version 1; the drawing scale 0.4 makes it 80 mm) and folder `stock_leaf/` with `variants.json`; `stock_flower.vat.glb` (species `stock_flower`, version 1) and `stock_flower/petal.png`.
- `variants.json` gains `stages`, the images per variant from health 1 to 0, evenly spaced: `["healthy", "withered"]` for the grass, `["healthy", "yellow", "withered"]` for the stock. File names stay `<variant>_<stage>.png`; the layers of a variant follow each other.
- The flower bake: unit is the radius of the open flower; origin the centre of the open flower, +Z the way it faces; the calyx reaches down to z = -0.8, where the stalk begins. `stage_times` run from 0 to 2: 0 to 1 the share of `opening_age` that has passed (up to 0.45 a closed, growing bud; colour at the tip from 0.3; then the petals unfold), at 2 wilted. The shader blends the stage of the age with stage 2 by lost health. Vertex blocks `position`, `normal` (stage), `part` (u32: 0 calyx, 1 petal), `uv` (static; on a petal u across and v from the throat to the edge).
- `petal.png`: R pigment, G white streaks, B yellow throat, A outline.
- Colour (GF18, GF43): the unused fourth number of a plant's pose clock texel holds the plant's tint in [0, 1), from its seed. Start and end colour of a flower follow from that tint and the flower's `phase` in the shader.
- `species/index.mjs`: `SPECIES`, by name `{ values, defaults, rates, create }`, the one list for world, plant page and bench. `params.species` (enum, structural), `params.grass`, `params.stock`.
- Wind (GF45): `ride(p, h)` in GLSL places a point of plant coordinates on the bent plant, taking it along with the stem point at height `h`. A stem vertex uses its own height, a leaf that of its base plus its sheath as today, a flower that of the foot of its stalk. So joints stay closed.

### 3.1 Wide leaves in the simulation (Opus, wave 1)

- **Owns:** `engine/` except `pose.mjs` and `pose-parts.mjs`, `species/stock.mjs`, `species/grass.mjs`, `species/values.mjs`; tests `glade-light`, `glade-engine-*` except `glade-engine-pose`, `glade-species-stock`, `glade-species-grass`
- **Scope:** `area_factor` as above, the two new flower values, and the stock's factor from a flat leaf 14 mm wide at its widest and 80 mm long with the photo's outline (compute it against `visibleWidth`, state the sum in the report). Then tune the stock back to the targets of 2.7 by values only, no new rules.
- **Must pass:** growth fingerprint of the grass equal; the bounds of 2.7 as they stand in `glade-species-stock.test.js` for 40 lone plants per mode (none loosened without a reason in the report); drought results beside those of 2.7; a test that fails if either `bladePoints` or `fullLeafArea` ignores the factor; step times of the bench for grass standing and stock in both modes, not above 2.7's by more than 5%.

### 3.2 The bakes (Opus, wave 1)

- **Owns:** `dev/organ/`, `assets/organs/`
- **Scope:** leaf and flower of the stock with their images, as above, from the shared code where it fits (`leaf_mesh.py` takes its outline as a parameter). Flower at most 120 triangles, stock leaf at most as many as the grass leaf (the page and world draw 34,000 and 68,000). Teeth are cut by the image. Three leaf variants. The grass's `variants.json` gains `stages`.
- **Must pass:** `grass_leaf.vat.glb` and the grass images byte for byte the same when baked again; a second bake of the stock gives the same bytes; Python tests: closed bud up to 0.45 (no petal point further from the axis than 0.35), four petals with a notch, radius 1 at stage 1, petals hang at stage 2, no triangle with a flipped normal at stages 0.6 to 1, leaf width 14 mm at scale 0.4; pytest and flake8. A picture of the flower at 0.2, 0.45, 0.7, 1 and 2 from above and from the side, and of the leaf, beside crops of the photo, in the scratchpad with its path in the report.

### 3.3 Wind as a function, leaves of any species (Opus, wave 1)

- **Owns:** `render/glsl.mjs`, `render/organ/leaf-*.mjs`, `render/gl.mjs`, `dev/organ-check.html`, `dev/organ-bench.html`; tests `glade-organ-*`
- **Scope:** `GLSL_WIND` becomes functions, `ride` among them; leaves ride at the height of their base plus sheath; `stages` per variant; the leaf renderer and its assets take the species' bake by name (`loadLeafAssets(base, name)`). Until 3.2 is merged, test with the grass files and a manifest of three stages made in the test. A manifest without `stages` is an error; add it to a local copy for checks, as 3.2 owns the file.
- **Must pass:** the grass is drawn pixel for pixel as before, with and without wind, in one fixed scene (before and after pictures from the same browser, difference 0; where compilers round differently, name the largest difference); a test or capture shows that a leaf with `base.z` 0.15 moves with a stem point of that height to within 0.1 mm; `npm test`.

### 3.4 One list of species, and the choice (Sonnet, wave 1)

- **Owns:** `species/index.mjs`, `params.mjs`, `panel.mjs`, `main.mjs`, `sim/`, `dev/plant-row.mjs`, `dev/step-bench.mjs`; tests `glade-params`, `glade-seeds`, `glade-state`, `glade-step`, `glade-scenarios`, `glade-plants`, `glade-field`, `glade-species-page`
- **Scope:** `SPECIES`, `params.species` (structural, default `grass`) and `params.stock` with its rates in both presets; the panel gets the dropdown and a folder per species; `main.mjs` builds the chosen species (parts are not drawn yet); `createState` takes the extinction of the chosen species. A seed whose energy no longer pays for a seedling is lost with its energy booked in `energyLost`, instead of stopping the glade (open point of 2.7).
- **Must pass:** the energy and water books of a stock glade balance over 20 s in both modes; a test with `leaf_mm` raised while cheap seeds are under way fails on the old code and passes; a switch of preset keeps `species` and does not reset; both species' `seed_water` are checked against `water_spawn_min`; `D` holds both sets; growth fingerprint of the grass equal; `npm test`, fitness.

### 3.5 Records of stems and flowers that live between steps (Opus, wave 1)

- **Owns:** `engine/pose.mjs`, `engine/pose-parts.mjs`, `render/field.mjs`, `render/organ/part-layout.mjs` (new); tests `glade-part-records`, `glade-engine-pose`, `glade-grass-field`
- **Scope:** records of stem pieces and flowers in the groups of the leaf records, written only when their plant decided or its pieces still grow, and moved by the shader through the plant's clock: base at the start and end of the step, direction, birth, health before and after, fade, `phase`, `turn`, stalk, row. Leaves on stem pieces get their moving base the same way (a further vec4 is allowed; say what it costs the grass). A JavaScript function that reads a record at a moment, as the shader will, for tests and for 3.6 to mirror. The plant's tint in the table. `heightMm` covers stems and flowers. The old per-frame functions stay until 3.6 removes them.
- **Must pass:** over 40 random stock plants in both modes, growing, resting, in drought and fading, each record read at 5 moments per step agrees with `poseParts` and `poseLeafBases` to 0.5 mm, 0.01 health, 0.01 fade; a resting plant writes nothing; leaf records of the grass unchanged in what they show; time of `packDueLeaves` and `writePlantTable` in a full standing meadow of flowers reported, aim 1.5 ms per frame or less.

### 3.6 Flowers and stems in world and page (Opus, wave 2)

- **Owns:** `render/`, `main.mjs`, `panel.mjs`, `dev/plant.html`, `dev/plant-row.mjs`, `engine/pose-parts.mjs`, `engine/pose.mjs`, `species/stock.mjs` (the texture variants only), their tests
- **Uses:** all of wave 1
- **Scope:** the flower renderer (`flower-bake.mjs`, `flower-assets.mjs`, shader), the stem tube of 3 or 4 sides, both by group from the records of 3.5; colour GF18, GF41, GF43, wilting GF44, wind GF45; the world draws the chosen species, the page both with the same renderers and with wind on the stock. The stand-ins and per-frame records go. The readout names flowers. Stems thinner than a pixel must not flicker: say how that was checked.
- **Must pass:** grass pictures unchanged against 3.3; screenshots of page and world (standing at 60 s, walking at 20 s, drought, wind) with paths; no console errors; joints closed in wind to 0.5 mm in a capture; at least 60 fps and GPU ms reported in the full standing meadow on the RTX 4070 (name checked), time per frame of the CPU parts; `npm test`, fitness.

**For the user at the gate:** a standing and a walking meadow of flowers in `npm start`, and single plants on the plant page. The look of the flower is the question, then the structure with wide leaves (GF39) and the time a flower takes to open (GF40).

## Phase 4: The mixed meadow

At the end of this phase grass and flowers share one meadow, with a slider for the flowers' share of the automatic seeds, and neither species crowds out the other.

**Facts (2026-12-27),** from a throwaway mix of both species (`implementation/glade/mix_prototype/`, local; `node run.mjs <preset> <share> <seconds> [stay|leave] [seed]`, settings by the environment: `PRIO`, `RES`, `BLIND`, `OV`; its code is not to be copied as it stands):
- With the values of Phase 3 the slider at 0.5 gives 43% flowering plants in walking but 10% in standing, settled within 30 s and stable from then on: in 30 s the grass makes 148,000 tries with seeds, the stock 258. A grass plant has its first seed at 4.6 s, a flowering one at 20 s.
- The cause is not the seed rate. A plant of the stock pays for seeds last, from what its store holds beyond 3 s of upkeep (GF37), and a growing plant never holds that. Higher `seed_rate`, dearer grass seeds or blind grass seeds alone changed next to nothing.
- Together these balance standing: seeds paid before new growth with 0.3 s of upkeep kept back, `seed_rate` and `wish` doubled (0.1 and 1.9), blind grass seeds, grass `seed_store` 10 with `seed_worth` 11.6. Share of flowering plants at 0.25, 0.5 and 0.75: 23 to 25%, 47 to 51% and 72 to 73% at 60 s; 23, 47 and 72% at 90 s. Without the blind seeds 26% at 0.5 and 30 s, without paying first 41%.
- Walking with these rules and unchanged values: 20, 40 and 67%; with `seed_rate` 0.7 and `wish` 10 for the stock and the dear grass seeds 48% at 0.5.
- Grass alone then spreads more slowly in standing: 2640 plants at 30 s instead of 3520, 3830 instead of 4250 at 60 s, with half the leaves at 30 s.
- No mix measured costs more than flowers alone: walking 6.0 ms per step at 0.5, 7.4 at 0.75, 8.2 at 1.
- Shading an opening flower by its drawn size changes the number of flowers by 1 to 3%.

**Decisions (grill of Phase 4, 2026-12-27)**
- **GF49 The species compete by their own seeds** (the user). The slider sets the flowers' share of the automatic seeds only (GF2), and the balance comes from tuning the seeding of both, not from a rule that draws the species of every seed.
- **GF50 A flowering plant pays for seeds before new growth** and keeps back only a short upkeep, a value of its own instead of `horizon_s` (changes GF9's order and GF37's reserve). Its flowers are valued by the seeds they will make, so it has to make them while it grows.
- **GF51 Blind seeds for the grass come now,** not in Phase 5 (GF10), and its seeds get dearer. So a share of 0 no longer gives today's grass exactly: it spreads more slowly in standing (the user agreed).
- **GF52 The share is a value per preset, 0.3 in both at the start.** Moving it affects new plants only.
- **GF53 An opening flower shades by its drawn size** (GF17).
- **GF56 The grass seeds from its surplus** (orchestrator, after 4.3): with `seed_store` 10 and `seed_worth` 11.6 a seedling spent its whole store on its first seed and stood at one leaf for 5 s. Now 20 and 6.5, with `lambda_max` 40 in standing to make up for its fewer seeds.
- **GF54 Speed is measured, not worked on,** unless the mix falls below 60 frames per s.
- **GF55 The extinction of light is one value of the glade,** not of a species, as all share one light map (orchestrator).

Interfaces settled by the orchestrator:
- Done before the WPs: `pool.kind` (Uint8Array, index into `SPECIES_NAMES` of `species/index.mjs`), `MeadowField` and its functions, `PLANT_WIND`, `packDueRecords`.
- "The species list": `readonly Species[]` in the order of `SPECIES_NAMES`, all species always present. It replaces the single `species` in `step`, `feed`, `sow`, `spawn`, `supplyOf`'s callers, `packDueRecords(field, state, speciesList, dt)`, `writePlantTable(field, plants, speciesList, intervalS, plantScale)` and `renderer.render(state, params, speciesList, field, time, options)`. Functions for one plant (`stepPlant`, `demand`, `supplyOf`, `appendPosed`) keep taking its species.
- `appendPlant(state, speciesList, kind, x, y, seed, paid = null)`.
- `params.flower_share`: number, 0 to 1, step 0.01, live, 0.3 in both presets. `params.extinction`: number, live, range and default of today's species value; `species.extinction` and the species' `extinction` values go. `params.species` goes (GF42).
- Which species an automatic seed is: one draw from the state's stream after its place is drawn and before the check for room, and none at a share of 0 or 1. So with a share of 0 the streams are as today.

### 4.1 Two species in one simulation (Opus, wave 1)

- **Owns:** `sim/`, `params.mjs`, `panel.mjs`, `main.mjs`, `species/`, `engine/species.mjs`, `dev/plant-row.mjs`, `dev/step-bench.mjs`; tests `glade-state`, `glade-step`, `glade-seeds`, `glade-plants`, `glade-scenarios`, `glade-params`, `glade-field`, `glade-roots`, `glade-economy`, `glade-species-*`, `glade-engine-species`, `glade-engine-plant`, `glade-engine-reproduction`, `test/helpers/`
- **Scope:** the species list and `kind` through the simulation; `flower_share` and `extinction` with panel, presets and `D`; the dropdown `species` goes. `main.mjs` keeps one list, rebuilt when a value of either species changes, with only the changed species made anew, and calls the renderer by the interfaces above; the readout always names flowers. `dev/step-bench.mjs` takes `grass`, `stock` or `mix` (share 0.5). `createStepScratch` and the map check what they checked. The grass's seeds and all values stay as they are.
- **Expected failures until 4.2 is in:** `glade-meadow-field` and tests of `glade-plants` that call the field; name them.
- **Must pass:** growth fingerprint `fbcf5280e89a38f9` with a share of 0 (the orchestrator adapts `growth.mjs`; the agent uses a copy adapted by itself); at a share of 1 the state after 20 s in both modes equals that of the base with `species: 'stock'`, checked by a hash of named values as in `growth.mjs`; at 0.5 the balances of water and energy hold after every step over 20 s in both modes; a test counts that over 2,000 automatic seeds the share is within 3 points of the slider; `kind` moves with its plant when older ones go (test that fails without `kind` in `TYPED_KEYS`); a value of one species changed live leaves the object of the other the same; step time of the grass at most 3% above the base (8 alternating runs); `npm test` but for the named, fitness.

### 4.2 Two species in one picture (Opus, wave 1)

- **Owns:** `render/`, `dev/plant.html`, `dev/organ-check.html`, `dev/organ-bench.html`; tests `glade-meadow-field`, `glade-part-records`, `glade-organ-*`, `glade-view`
- **Scope:** records in groups by species and turn, so that each species' renderer draws only its own; the plant table's fade clock and all else that reads a species by the plant's own; a change of one species' values packs that species anew, not both. Each renderer keeps its own `bendHeight`. Counts and height cover both. No work per frame for a species without plants beyond a constant.
- **Until 4.1 is in:** `main.mjs` still passes one species. Check the world with a local, uncommitted patch.
- **Must pass:** a glade of grass alone and one of stock alone are drawn pixel for pixel as on the base, in one fixed scene each, with and without wind; over 20 s of a mix built by hand (kinds set in the test, plants dying and slots moving) the records equal those packed from nothing at every step, and no record lies in a group of the other species; a screenshot of a mix at 0.5, standing at 30 s, without console errors; time of `packDueRecords` and `writePlantTable` for the mix not above that of the dearer species alone; `npm test` but for tests that need 4.1, named; fitness.

### 4.3 The balance (Opus, wave 2)

- **Owns:** `engine/`, `species/`, `sim/seeding.mjs`, `params.mjs` (values only), `dev/plant-row.mjs`, `dev/step-bench.mjs`; all `glade-*` tests but those of 4.2
- **Uses:** 4.1
- **Why Opus:** the order of paying meets the rest gate and the bookkeeping, and values are tuned against two sets of targets at once.
- **Scope:**
  - GF50: seeds are paid before `invest`, from the store less the upkeep of `reproduction.reserve_s` (new, value `seed_reserve_s`, start 0.3), in the full decision and at rest alike. Comments, `seedWaitsFor` and the plant page follow.
  - GF51: every species' badly landed seed is lost with its energy, booked in `energyLost`; the code for seeds that wait goes.
  - GF53: `flowerPoints` takes the radius the bake shows at that share of the opening (0.13 of the full one at 0.45, 0.95 at 0.9; read the exact curve from `dev/organ/flower_mesh.py`).
  - Tune by values only, starting from the facts above, first standing, then walking.
- **Must pass:**
  - share of flowering plants, mean of 3 seeds, within 5 points of the slider at 0.25, 0.5 and 0.75, standing at 60 s and walking at 30 s; and over 180 s standing it moves by at most 5 points after 60 s
  - lone stock plants, 40 per mode: the bounds of `glade-species-stock.test.js` as they stand, none loosened without a reason in the report; drought results beside those of Phase 3
  - grass alone, standing: at least 2,500 plants at 30 s and 3,700 at 60 s; lone grass plants grow as before but for their start and seeds
  - balances of water and energy over whole lives and in the mixed glade; the comparison of plants that may rest with plants forced to decide, over random settings
  - tests that fail if seeds are paid after growth, if the reserve is `horizon_s`, or if a grass seed survives a bad landing
  - step times of the bench for grass, stock and mix in both modes, stock and mix not above 5% over the base
  - `npm test`, fitness

**For the user at the gate:** screenshots and short videos of the mixed meadow in both modes, and the world itself in `npm start`. The questions are the mix at 0.3, whether the thinner young grass is right, and the flowers' look beside grass.

## Phase 5: The grass follows

At the end of this phase grass and flowers live by one set of rules, and the old ones are gone from the engine. The grass takes over water by worth (GF11), reproduction as its goal (GF5) and the network of worth (GF27): it may lose every leaf and grow again.

**Facts (2026-12-28),** from a throwaway prototype (`/home/david-james/Desktop/CoBeART/implementation/glade/grass_prototype/`, local; read its `FINDINGS.md`; its code is not to be copied as it stands). Grass alone, standing, unless noted:
- Today: 2,914 plants at 30 s and 3,824 at 60 s, leaf area 34,793 at 30 s. Growth fingerprint `cb6cd5f5dfa34eb1`, 538 tests.
- Ears that end their shoot: 5 per plant and 41% less leaf area. Ears in the axil of a leaf, as a second option of the bud beside the side shoot, leave the tip growing.
- Ear cost 6, its water and upkeep 0.2 of a full-size leaf's, root water 0.02 of a unit's uptake, `seed_rate` 0.05, `wish` 0.005: 2,773 plants and leaf area 29,956 at 30 s (14% less), about 1 ear per plant, first ear at 17 leaves in the median and 5 in the lowest tenth, flowers 55% at a slider of 50% and 60 s.
- `seed_rate` 0.2, `wish` 0.02: 20% less leaf area, first ear at 5 leaves in the median, flowers 49%. Values between are open.
- Walking, `seed_rate` 0.25 to 1 with `wish` a tenth of it: flowers 43% at 50% and 30 s, leaf area not below today's.
- After 3 s without water standing plants have about 14 shoots 15 s later if the tips outlive their leaves, 9 without the drought. Walking plants all regrow after 1.5 s; without the tips all die.
- Walking, the foot leaves at 10 s: leaf area at 14, 16, 18 and 20 s is 6,659, 3,090, 112 and 19 (today 10,046, 5,504, 1,702 and 42). Leafless plants: 460 at 18 s, 197 at 20 s, 57 at 22 s.
- Resting turns: standing grass 27% (today 0 to 3%), settled mix 59% (25%). Yet the step takes longer: slowest 5 s 10.4 ms against 8.3 on the same pinned cores, unoptimized.

**Decisions (grill of Phase 5, 2026-12-28)**
- **GF57 The grass makes its seeds in ears that are not drawn** (the user): the same rules everywhere, with an invisible organ. In the engine an ear is a flower like any other.
- **GF58 At most 20% less leaf area than today's grass, less if possible, and no plant that stops after a few leaves to make an ear** (the user). Checked as: leaf area of grass alone, standing at 30 s, at least 80% of 34,793, aim 85%; at least 10 leaves in the median at a plant's first ear.
- **GF59 An ear grows in the axil of a leaf,** as an option of the bud beside its side shoot (orchestrator, from the measurements). The tip goes on.
- **GF60 On a shoot without stem pieces only the tip outlives a lost leaf;** its bud goes with it. In every species. Changes the last sentence of GF24 and GF36's last one.
- **GF61 Roots cost water to keep, in every species, and wither unit by unit when they miss water or energy. A plant is dead when its last root unit has withered or nothing that could grow is left.** The last unit withers only on a plant without leaves, flowers and stem pieces. No timer. Until then a leafless plant is invisible and keeps its place.
- **GF62 The trail behind a walking foot may fade about 1.5 s earlier than today.** Its length is tuned in the arena, not by ground that stays wet longer.
- **GF63 Own seeds stay at about a quarter of all plants.** The slider sets the rest.
- **GF64 Whether the flowers stand higher is judged at the gate,** from pictures of the present and a taller variant.
- **GF65 Ears grow from the fourth leaf of a shoot on** (`ear_place`, found in 5.3, as the stock's `flower_place`). Without it the walking grass made no seeds of its own at all.
- **GF66 A bare tip is kept only while growing there would pay** (orchestrator, after 5.4). As for a bare stem piece (GF23), its worth is the best that could grow from it, judged as all dropping is at usual prices and at those of the moment (GF34). On a plant with nothing else alive the tips stay, and its roots end it (GF61). Without this a plant collects the tips of its dead shoots for good: on ground that dries and is watered every 19 s it has 65 shoots after 8 minutes, 43 of them bare, instead of 12, and the step takes about twice as long. In a steady standing glade 7 of 12 shoots are bare.

Interfaces settled by the orchestrator:
- `species.roots.water`: number at least 0, water per s one root unit uses; required.
- `species.organs.flower.drawn`: boolean, optional, true if left out. `false`: the organ has no record, no height, is not counted by the world's readout and needs no bake. The engine reads it only for the lean of a shoot (5.3); the light map takes an ear by its small `radius_m`.

### 5.1 Roots that drink and wither, tips that outlive (Opus, wave 1)

- **Owns:** `engine/`, `species/`, `sim/`, `params.mjs`, `dev/plant-row.mjs`; tests `glade-*` but those of 5.2
- **Why Opus:** the order of serving, the bookkeeping, the rest gate and death all meet here.
- **Scope:**
  - `roots.water` and `organs.flower.drawn` in `engine/species.mjs` with checks and typedefs. Root water in every sum of a plant's water (`steadyWater`, `fullWater`, the rest memo, demand on the ground) and in the worth of a further root unit.
  - GF61 for species with `reproduction`: roots are served first; what they miss of water or energy withers the outermost unit over `wilt_s`, and its energy is booked as lost. The gate wakes a plant whose roots miss something. A dead plant without organs leaves the pool at once.
  - GF60 for species with `reproduction`. A leafless plant keeps its stores and grows again when that pays.
  - The stock gets a value `root_water` (start 0.02 of its uptake, per preset) in its table and panel group. The grass gets `roots.water: 0` and stays on its old rules until 5.3.
- **Must pass:**
  - growth fingerprint of the grass unchanged: `cb6cd5f5dfa34eb1`, 46 runs
  - water and energy balance after every step for stock over whole lives with droughts, in both modes and over 40 random settings
  - tests, each failing without its rule: a unit withers when roots miss water, and when they miss energy; the last unit stays while a leaf, flower or piece lives; a leafless plant with water grows again; without water it dies and leaves the pool; the tip stays and the bud goes on a shoot without pieces; a shoot with pieces behaves as before
  - resting plants compared with plants forced to decide, over random settings with droughts, for the stock
  - the bounds of `glade-species-stock.test.js` as they stand; drought survival beside that of the base in the report; share of flowers in the mix at 0.5 beside the base
  - `npm test` but for tests that need 5.2 (name them), fitness

### 5.2 Ears that are not drawn (Sonnet, wave 1)

- **Owns:** `render/`, `main.mjs`, `dev/plant.html`, `dev/plant-view.mjs`, `dev/plant/`; tests `glade-meadow-field`, `glade-part-records`, `glade-organ-*`, `glade-view`
- **Scope:** `drawn: false` as in the interfaces: records, plant heights, the readout's flower count, `loadSpeciesLook` (no error for a missing bake). The plant page lists ears as organs and says that they are not drawn. A species whose only non-leaf organ is an undrawn flower must cost no more to pack than one of leaves alone. Until 5.1 is in, tests build such a species by spreading `drawn` over a checked one.
- **Must pass:** the records of the grass and of the stock are the same as on the base over 20 s of a mix in both modes; tests that fail without each rule: no flower record, no height, no count, for a grass that carries hand-placed ears, with plants dying and slots moving; the leaves of an eared plant have the same records as without ears; records packed step by step equal those packed from nothing, for a mix of stock and eared grass; the world and the plant page load without console errors, with a screenshot of each; `npm test`, fitness

### 5.3 The grass on the new rules, and the balance (Opus, wave 2)

- **Owns:** `engine/`, `species/`, `params.mjs`, `panel.mjs`, `dev/plant-row.mjs`, `dev/step-bench.mjs`; all `glade-*` tests but those of 5.2
- **Uses:** 5.1, 5.2
- **Why Opus:** values are tuned against several targets at once, and what limits a target must be found before it is tuned.
- **Scope:**
  - The grass gets `reproduction` and an undrawn ear (GF57, GF59) with values for the ear's cost, water and upkeep, its seeds and `root_water`, named and grouped as the stock's; `seed_worth` goes. Start from the facts above.
  - An undrawn flower does not count in the lean of its shoot (`engine/pose.mjs`), or an ear that withers would tilt leaves for no visible reason (found in 5.2). This is the one place where the engine reads `drawn`.
  - Tune by values, first standing, then walking, against the checks below. The stock's values may move within its own tests.
  - Tests that state the old grass rules are rewritten to the new ones, never loosened without a reason in the report. The old paths in the engine stay until 5.4; list what no species reaches any more.
- **Must pass:**
  - GF58: leaf area at 30 s at least 27,834 (aim 29,574), median of at least 10 leaves at the first ear and at least 4 in the lowest tenth, each for 3 seeds; at least 2,500 plants at 30 s and 3,700 at 60 s
  - share of flowering plants, mean of 3 seeds, within 5 points of the slider at 0.25, 0.5 and 0.75, standing at 60 s and walking at 30 s; over 180 s standing it moves by at most 5 points after 60 s
  - walking: leaf area under the foot at 10 s not below the base; the fading trail beside the facts
  - no edge: each new value 25% up and down leaves the grass seeding and the leaf area within 15% of the tuned one
  - no seedling dies of a seed it has not finished paying (GF12), in shade of leaf area index 2.5 as well
  - balances and the rest comparison as in 5.1, for grass and mix
  - lone plants of both species, 40 per mode: leaves, shoots, ears, first ear and seeds in a table beside the base; the stock's bounds as they stand
  - `npm test`, fitness

**After 5.3:** leaf area of grass alone, standing at 30 s, 30,400 (13% less), first ear at 17 leaves in the median and 15 in the lowest tenth; flowers at 0.25, 0.5 and 0.75: 23, 47 and 74% standing, 23, 47 and 72% walking. Growth fingerprint from here on: `implementation/glade/flowering_tools/growth2.sh <glade folder> <out file>`, 60 runs of grass, stock and mixes, `d2f767fa6458d7dc`. Open:
- In walking only 3% of the grass comes from its own seeds (16% before), against GF63. More of them (`seed_rate` 0.75 to 1.5) push the flowers below 45% at a slider of 50%, or need a stock that breaks its bound on flowers per stem. For the user at the gate.
- In walking `need_steepness` and `seed_rate` 25% off move those few seeds by up to 30%, the leaf area by 3%.
- The step of the standing grass takes 7.2 ms on average, above GF4's 5: for 5.6.

### 5.4 The old rules go (Sonnet, wave 3)

- **Owns:** `engine/`, `sim/`, `species/`, `dev/` but its bakes, comments in `render/` that name old rules; all `glade-*` tests
- **Uses:** 5.3's list of paths no species reaches
- **Scope:** every branch on `reproduces`, `livesByWorth` or `seeds.worth`, and all code, fields, parameters, comments and tests that only the old rules used, such as `wilt`, `dropLeaves`, `offerSeed` and serving the youngest leaf first. `reproduction` becomes required in `engine/species.mjs`. Test species without it get one. Names that only made sense beside the old rules lose their suffix (`dropByWorth`, `restInBloom`). No change of behaviour.
- **Must pass:** the orchestrator's growth fingerprint of 5.3 unchanged, which by then covers grass, stock and mixes, random settings and droughts; the world and the plant page load without console errors; no hit for `reproduces|livesByWorth|seed_worth|seeds\.worth` in the glade folder outside `ROADMAP.md`; every remaining export has a user outside its own file; test count and each removed test named with its reason; `npm test`, fitness

### 5.5 Bare tips that no longer pay go (Opus, wave 4)

- **Owns:** `engine/`, `species/` (values), `dev/plant-row.mjs`; all `glade-*` tests
- **Why Opus:** worth of a place, the rest gate and regrowth after a drought meet here.
- **Scope:** GF66, in every species. What goes with a tip is its place and what was paid there, booked as for any lost place. Nothing else about growth changes on purpose; values are touched only if a target of 5.3 is missed.
- **Must pass:**
  - ground that dries and is watered again for 480 s (`implementation/glade/grass_tools/cycle.mjs`, `standing 0 480 8 11 1`, `8 9 1` and `10 30 4`): symbols and shoots per plant level off, at most 1.5 times those of a steady glade
  - the targets of 5.3 for leaf area, first ear, plants, share and trail; plants come back after a drought as in the facts (leaves 15 s after 1.5 s without water in walking, 3 s in standing)
  - tests that fail without the rule, without the guard for the last tips, and if only the prices of the moment count
  - balances and the rest comparison as in 5.1, for grass, stock and mix; `npm test`, fitness

**After 5.5:** growth fingerprint `d5cc3220211c4e64` (60 runs). A grass plant has 4.3 shoots instead of 11.6 and as much leaf area; on ground that dries again and again it keeps 4 to 6. Flowers in walking at 0.5 come to 43.5% for seeds 1 to 3 and 46.4% for 12 others: judge walking shares over at least 6 seeds. Step of the standing grass 6.3 ms.

### 5.6 Speed (Opus, wave 5)

- **Owns:** `engine/`, `sim/`, `dev/step-bench.mjs`; tests for what it adds
- **Scope:** measure where the step of the standing grass and of both mixes spends its time, then skip needless work. Results stay the same; a shortcut that changes them needs the orchestrator's word. No target figure, but GF4's 5 ms on average for the grass holds.
- **Must pass:** growth fingerprint unchanged; step times of grass, stock and mix in both modes against the head of 5.5 and `8d18edf`, 8 alternating runs on fixed cores; `npm test`, fitness

**For the user at the gate:** screenshots and short videos of the grass and of the mix at 0.3 in both modes, the new reference numbers, a foot that leaves in walking, and flowers at today's height beside a taller variant (GF64). `BRIEF.md` and `CLAUDE.md` then describe the finished model.

**After 5.6:** the step takes 6 to 10% less in every meadow with identical results (same fingerprint). Mean from 10 s on: standing grass 4.75 ms, walking grass 3.6, stock 5.5 and 7.2, mix 4.0 and 5.1 (standing and walking). `step-bench`, which averages the last 3 s, still gives 5.6 ms for the standing grass once the glade is full (6.4 before), above GF4's 5. The cost is spread flat and no exact shortcut is left that closes the gap. Not taken: resting despite bare tips (no gain).

## Deferred (not in this roadmap)

- **Falling petals** (the user likes this idea very much, 2026-12-26): petals of a wilting flower come loose, drop and lie on the ground for a while before they fade, as in the photo.
- **Tuning both presets in the arena** (`GM` Phase 4, deferred by the user on 2026-12-26): size and fullness, how fast plants appear behind a walking foot, how quickly a standing meadow spreads, lingering and wilting, with `foot_role`, `R`, `water_input`, size and spacing. A warning for then: a resting plant's water for photosynthesis is an estimate, within 1% at the presets but 10 to 25% too high in up to 2% of random settings. If the ground dries oddly fast, look at `remember` in `engine/rest.mjs`.
- **A seeding burst at each footfall** (dropped for now, 2026-12-24): the foot crossing a low height plants a dense patch. Needs a much lower automatic rate in walking.
- **Music shapes the light** (the user, 2026-12-24): aspects of the music turn the constant light into one that differs across the arena.
- **Painted textures** from the user (GE19). Not to be raised before early January 2027.
- **Structure and speed:** `sim/rng.mjs` belongs beside the engine, which imports it. `MeadowField` splits into wind and leaf records. `spill` over the span of wet cells per row instead of their box, 1 to 2% of a frame, about 15 lines.
- **Carried over:** wind gust tuning and hand-driven wind; the wind clock's loss of precision over long runs; both feet, audio, an ellipsoid foot field, automatic preset switching.
- **Stems that lost all their flowers.** GF24 stays: such a stem never blooms again, as its bare end goes with its tip. Its leaves earn more than it costs, so it stands on as a leafy stalk (after 2 s without water 90 of 132 stems of standing plants). The user's idea for a later roadmap is to prune unproductive branches: go along a stem and sum the worth of all that stands above each piece, and drop the branch where the sum is below what comes back of it. Tried on 40 plants per mode: the sum also counts the stem under the flowers, which today's rule for single organs misses, and it hardly ever acts on plants that lack nothing. But alone it does not remove these stems, as their sum is positive, and in a drought it drops whole clusters at once (13% of the flowers left after 1.5 s instead of 44%). It would need to weigh what else could grow in that place. The other cure tried is that a dropped end piece gives its tip back to the piece below: 86 of 90 such stems bloomed again, but it loosens GF24. Patches and results: `implementation/glade/flowering_prototype/pruning/`.

## Outcomes

One subsection per phase: commit ids, test results, decisions, lessons, and the next phase's base commit.

### Phase 1: Several kinds of organs (2026-12-26)

Built on `gf-1-organs` from `5b4e25c`: 1.1 `925c649`, 1.2 `3e57577`, 1.3 `d4f0bd1`, fixes of the reviews `33b90c1` to `c370fb5` and `2f9b9e9`, split and tidying of the engine `45fa168` and `6029420`, saved work `394ff19`, last tests `288afb0`. The next phase starts from the head of `main` after the merge.

- **Results:** the grass is bit for bit the same (growth fingerprint `fbcf5280e89a38f9`, 46 runs, `implementation/glade/flowering_tools/growth.sh`); 427 tests; fitness 0 violations; step 3.66 ms against 3.70 before the phase (8 alternating runs each). The world and the plant page ran in Electron without errors.
- **Modules now:** `engine/plant.mjs` (life and order of a step), `plant-light.mjs`, `losses.mjs` (wilting, dropping, death, fading), `options.mjs` (what places offer), `projects.mjs` (valuing and paying), `stems.mjs`.
- **Decisions during the phase:** GF21 to GF28. GF27, the network of worth, replaces two attempts to rule when a plant may lose its last leaf; the user prefers the economy over single rules.
- **Reviews:** correctness 3 rounds (3, 2 and 1 defects, the last left for Phase 2), structure, optimization, final correctness without defects.
- **Lessons:**
  - The grass can be compared by named values only; a hash over every field reports each new field as a change.
  - One series of 5 speed runs cannot tell 1% from 3%. Alternate at least 8 runs on fixed cores with nothing else running.
  - A function that outgrows V8's inlining limit (460 bytecodes) costs the grass about 1%; `indexShoots` is past it.
  - Test species at one phyllochron hide faults: the worst defect showed at 0.16 s and above 1 s only.
- **Fixer models:** Jev said Opus for all five fix briefs. Sonnet did two of them well (the last-leaf fix, later withdrawn; round 1), Opus the others, one of which was stopped when the design changed.

### Phase 2: The flowering plant's life (2026-12-27)

Built on `gf-2-life` from `aa395f0`, one commit or more per package, and fixes of the reviews `78e94cf`, `2254152`, `19cf3e9`, `f2541e0`, `6184545`, `1611918`, `b97b31c` and `a667e2d`. The next phase starts from the head of `main` after the merge.

- **Results:** the Virginia stock lives in the simulation and on the plant page. Means of 40 lone plants, standing and walking: 4.5 and 4.3 stems, 12.3 and 12.8 flowers, 3.7 and 4.5 flowers per blooming stem. The grass is bit for bit the same (`fbcf5280e89a38f9`, 46 runs); 495 tests; fitness 0 violations. Step, mean and slowest 5 s, single runs: grass standing 3.5 and 4.1 ms, stock standing 3.0 and 7.8 (80 s), stock walking 8.1 and 11.1.
- **The user's judgement:** the structure "looks great" (after GF38, on the build of 2.7). GF24 stays; pruning is in "Deferred".
- **Modules new or changed in role:** `engine/fading.mjs` (what time does to lost organs), `serving.mjs` (order by worth), `reproduction.mjs` (need and worth of flowers), `usual.mjs`, `species/values.mjs` (value tables and checks of all species). `reproduces(species)` marks every branch that Phase 5 takes out.
- **Reviews:** correctness 2 rounds (1 defect, then none), structure (all 8 proposals taken), optimization (5 of 7 taken, about 3% of a step for walking stock), final correctness (1 rare defect, fixed).
- **Lessons:**
  - Look at photos of the real plant before settling a structure: the first one was built from a guess and redone.
  - Presets hide differences in growth. Compare the stock over random values too (15 random settings showed one that the presets did not).
  - Breaking lines one by one found four rules without a test that reading the tests had not.
- **Fixer models:** two briefs went through Jev, both `judge` (substance 0.00 and 0.08, reach about 0.6). Own choice Sonnet for both, both right the first time. The other fixes: Sonnet for values and speed, Opus for the engine-wide refactor, all without a second round.
- **For Phase 4:** walking stock is at its speed limit alone. Its cost is spread evenly and 84% of its turns are full decisions, so more speed needs fewer decisions, not cheaper ones; letting plants rest a little more often did not help. The page and the bench each keep a list of species; the world needs one, in `species/`.

### Phase 3: Shapes and drawing (2026-12-27)

Built on `gf-3-look` from `6e54dc6`: 3.1 `76bad31`, 3.2 `e7d47cc`, 3.3 `27d615a`, 3.4 `3205a19`, 3.5 `9a2a365` and `1a36a58`, 3.6 `1dd72bd`; fixes of the reviews `c2fc083`, `8b93a4e`, `bdadb2d`, `b7c43ff`, `b4ea823`. The next phase starts from the head of `main` after the merge.

- **Results:** the world and the plant page draw the stock with real leaves, stems, buds and flowers in wind. The grass is the same bit for bit (`fbcf5280e89a38f9`, 46 runs) and pixel for pixel; 525 JavaScript tests, 243 and 99 Python tests, fitness 0 violations. On the graphics card organs stand within 0.1 mm of the records, joints in wind open by at most 0.15 mm.
- **The stock with wide leaves** (40 lone plants, standing and walking): 4.4 and 4.2 stems, 17.7 and 17.3 leaves, 14.5 and 13.9 flowers. In a total lack of water of 4 s 37 of 40 standing plants die, before 26.
- **Speed:** step of the stock 6.3 ms walking and 2.4 standing on average, slowest 5 s 9.5 and 6.5. Full standing meadow (36,000 flowers, 95,000 stem pieces, 49,000 leaves) at 60 fps and about 4 ms GPU on the RTX 4070, measured by the agent of 3.6.
- **The user's judgement** (2026-12-27, from screenshots of both modes instead of a look in Glade): "The look is good from what I can tell, I'm impressed!"
- **Modules new:** `species/index.mjs` (the one list); `render/organ/`: `part-layout.mjs` (records and readers), `part-groups.mjs` (groups and appending), `part-glsl.mjs`, `plant-data.mjs`, `plant-renderer.mjs`, `species-look.mjs`, flower and stem renderers; `dev/organ/leaf_bake.py`, `flower_mesh.py` and the stock's bakes.
- **Reviews:** correctness 1 round without defects, structure (6 of 7 taken, the renames left for Phase 4), optimization (packing about a quarter faster with identical records), final correctness (1 small defect, fixed).
- **Known and accepted:** a preset switch during a drought can close 1 to 4 of 3,700 wilting flowers in one frame; from above the flowers of a stem form a ring around a dark middle, which comes from the plant's structure; the throat is a plain disc and petals are more alike than in the photo.
- **Lessons:**
  - A test that depends on tuned values can pass without reaching its case. Set the case up by hand and count it.
  - An agent's list of owned files must include the typedefs of what it changes.
  - Copying a value to a variable in GLSL can change the rounding of positions; compare pictures of the grass after every shader refactor.
- **Fixer models** (own choice; Jev): coverage fix Sonnet (sonnet, reach 0.09), right but its case still hung on tuning; render refactor Opus (opus, 0.97), engine refactor Sonnet (opus, 0.95), packing Opus (opus, 0.97), stem fading Sonnet (judge, 0.53), all right the first time.

### Phase 4: The mixed meadow (2026-12-27)

Built on `gf-4-meadow` from `dfbd6df`: renames and `pool.kind` `ee6aeb5`, 4.1 `79fc150`, 4.2 `5e8cfc3`, 4.3 `fd077b2` and `6574be5`; fixes of the reviews `9227fdb`, `e487ea8`, `84b7ce8`, `7735734`, `5b336b7`. The next phase starts from the head of `main` after the merge.

- **Results:** grass and flowers share one meadow. Share of flowering plants, mean of 3 seeds, at 0.25, 0.5 and 0.75: standing at 60 s 22, 46 and 70%, walking at 30 s 24, 49 and 75%. 538 JavaScript tests, fitness 0 violations. 4.1 and 4.2 left the growth of the grass bit for bit the same; 4.3 changes it on purpose (fingerprint now `cb6cd5f5dfa34eb1`, 46 runs).
- **Grass alone, standing:** 2,900 plants at 30 s and 3,800 at 60 s; leaf area 8,100 at 10 s (4,100 before the phase) and 34,800 at 30 s (36,600 before).
- **Speed:** the mix holds 60 fps in both modes on the RTX 4070, 3 to 4.5 ms GPU. Step, slowest 5 s: mix 5.0 ms standing and 5.9 walking, grass 3.5 and 2.8, stock 7.7 and 9.1. **Accepted misses** by GF54: the 5% limit of 4.3 for stock and mix in standing, and the 5 ms of GF4 for the mix in walking.
- **The user's judgement** (from videos and screenshots at 0.3): "The videos and screenshots look good!"
- **Reviews:** correctness 1 round without defects (4 hardening items, 2 taken, 2 noted for Phase 5), structure (5 small leftovers, all taken), optimization (rest for seeding grass left for Phase 5, one slider text taken), final correctness without findings.
- **Lessons:**
  - Before calling a target out of reach by tuning, find out what limits it: here the order of paying, not the seed rate.
  - A balance can be met by crippling one side. Look at the leaf area and at single plants, not only at the share.
  - A value that decides by a threshold can sit right on its edge. Scan its neighbours before settling it.
  - Pictures with a clock driven by the script run at true speed under any load and repeat pixel for pixel, which also checks refactors.
- **Fixer models** (own choice; Jev): seed values Sonnet (opus, reach 0.96), slider texts and test bound Sonnet (opus, 0.94), leftovers Sonnet (opus, 0.95, blind checks), all right the first time.

### Phase 5: The grass follows (2026-12-30)

Built on `gf-5-grass` from `8d18edf`: 5.1 `4c70691`, 5.2 `58bac55` and `62abbe8`, 5.3 `309be96`, 5.4 `40eeb9d`, 5.5 `0e13d45`, 5.6 `6b8c780`; fixes of the reviews `ef7f0e5` to `b972f33`.

- **Results:** grass and stock live by one set of rules and the old ones are gone. 567 JavaScript tests, fitness 0 violations. Numbers are under 5.3, 5.5 and 5.6.
- **Speed:** a full standing glade of grass takes about 5.6 ms per step in Node and 4.6 to 5.1 in Electron's V8, which runs the show. Steps of 40 to 95 ms in `step-bench` are garbage collection that comes from never pausing; at 60 steps per s the slowest was about 14 ms. **Not measured:** the frame rate on the RTX 4070. The card had crashed at the gate, and the user then skipped the check.
- **The user's decisions at the gate (2026-12-30):** the flowers keep their height (GF64); accepted are 3% of walking grass from its own seeds (against GF63), a trail that fades about 2 s sooner (GF62 allowed 1.5), and dead leaves that swing upright by up to 15 degrees when the foot returns to drying grass.
- **Reviews:** correctness 3 rounds (1, 1 and 0 defects), structure (no defects, cleanups taken), optimization (no exact shortcut left), final correctness (only the swinging leaves).
- **Left open:** two finds in `implementation/TODO.md`: sheaths that climb without limit under repeated drought, and an old lean that may be replayed once.
- **Lesson:** set a time limit on speed work, and measure in the engine that runs the show.
