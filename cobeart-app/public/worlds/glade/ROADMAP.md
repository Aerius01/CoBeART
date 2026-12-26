# Glade flowering roadmap (GF)

Load the `orchestrate` skill before any implementation work. The user names the phase to run.

**Roadmap ID:** `GF`. Scope: a first flowering species, Virginia stock, that lives by the economy of the grass and shares the meadow with it. It is the template for flowering species, as the grass is for the others. Decisions are numbered `GF1`, `GF2` and so on.

**Status (2026-12-26):** Phase 1 complete (branch `gf-1-organs`). Next: Phase 2, from the head of `main` once Phase 1 is merged. Its WPs are written at its start.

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
- **GF14 A stem's sites offer a leaf and a flower until the stem has made its first flower, then only flowers.** Worth decides when.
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

At the end of this phase the flowering species lives in the simulation and on the page for single plants, with simple stand-in shapes. WPs are written at its start, with what Phase 1 left behind. Contents:

- **The species** (new `species/stock.mjs`): its rules for tuft, stems, branching and flowers (GF13, GF14), and its values with slider ranges, for standing and walking.
- **Reproduction** (GF5 to GF9): the need and its curve in `engine/economy.mjs` or beside it, worth of energy derived from it, seeds that need an open flower.
- **Worth through the network, upkeep of water for stems, shortage by worth, life without leaves** (GF27, GF11), and **blind seeds** (GF10), for this species.
- **First step, before the WPs:** port the one-plant simulation's formulas into a branch of the real engine and repeat its sweeps with water, neighbours and geometry, in both modes. The results set the targets.
- **Left by 1.1:** an unpaid option stays open even when its rule would no longer offer it, so GF14 needs leaf options already open on a stem to be withdrawn at its first flower. The need to reproduce becomes an input the rest gate must watch. `flowerWorth` in `engine/economy.mjs` is the one function to replace. Many flower options share one return and cross 1 together: inside the rest gate's 2% on prices a plant then waited with 32 energy it would have paid at a return of 1.008.
- **Left by 1.2:** a side shoot's `base` is in plant coordinates as if there were no pieces, so a rule adds its offset to the parent's `base`, as the grass does; the pieces then move the shoot. A species whose seedling starts with pieces states `seedling.stem_size`. `pieceAt` and `standOf` in `engine/stems.mjs` give a renderer the place of a piece or organ. While a piece grows, every blade above it is placed again at each turn, so measure the step with flowering plants. A flower's shade is charged from the moment it is built, before it is open.
- **Left by 1.3,** all seen with a test species, to be judged with the real one:
  - Watered, it blooms after 4 to 5 s at 12 leaves, but then carries over 100 flowers after 60 s: only their upkeep limits them until the need to reproduce exists (GF6).
  - About 5% of the pieces are dropped within 0.8 s of being built, likely as paying for them made energy dearer.
  - Only the oldest leaf or flower of a shoot is judged for dropping, so a worthless flower high on a stem waits behind an older healthy leaf and holds the stem up. A side shoot without pieces never drops its last one, which holds its stem piece too. Water by worth (GF11) reaches the same code.
  - In a drought plants with stems shed their leaves within about 2 s, where grass took 8 s.
  - `dropOrgans` judges a leaf or flower on a growing piece by the light it takes from the plant's own leaves where it is now, not where it will stand. With stems that lengthen over 12 phyllochrons or more (the test species: 2), a plant can build a flower that pays and drop it one or two phyllochrons later. The light it catches is already read at its full height (`readRisen`).
  - A turn of a growing plant with stems (on average 91 pieces and 54 leaves at the end) costs about 37 to 40 microseconds once the code is warm and about 70 in the first seconds of a process, against 8 for a grass plant.
- **For GF27:** `waterPrice` divides by what leaves and flowers could use, so a plant without any gets an infinite price ratio, or NaN when it holds no water either; the water its stems need must enter it. `retire` in `engine/losses.mjs` holds the present condition of death. The rest gate assumes that a bare piece that costs upkeep is kept only by an option worth paying.
- **First commits of GF27, from the structure review of Phase 1** (behaviour kept, the grass bit for bit):
  - One definition each of a living shoot and a living plant. Today the index (two mirrored conditions), `retire`, `mayDrop` and `hasLivingPiece` each have their own and must agree. The index should also link its shoot `s` to the `Shoot`, filled only for plants with flowers or stems.
  - `index.stemSize` is summed only in `indexPlant`, not in `indexOrgans` as the leaf area is. Once pieces wither, a dead piece could go on being charged upkeep, and the energy books would still balance.
  - `Project.organ` of a stem option is the imagined leaf or flower, not what is built. Two fields with one meaning each: `builds` (its price and kind) and `serves` (what it is valued by).
  - `organs.stem.flows = { water, upkeep }` as for leaves and flowers, and one function for the present value of keeping an organ, used by the stem options and by the dropping of pieces.
  - To decide first: whether a stem piece gets a slot and a place in the order in which organs are served.
- **When organs wither by worth instead of age** (GF11, GF27), `addFaded` and `ageOrgans` in `engine/losses.mjs` and `refreshOrgans` in `engine/pose.mjs` no longer hold: they stop at the first living leaf or flower of a shoot, as today these end from the oldest on. That saves the grass 3 to 4% of a step, so keep it for what still ends in that order.
- **For its grill:** how a plant sees past a passing drought without being told that rain will come; whether a plant counts its chance of survival, so that new leaves lose worth when death is likely while seeds, which outlive it, keep theirs, and whether it may then die of seeding (against GF12); the tilt of flowers, at random around the direction of their stem (in the photo the outer ones lean outwards with it), branching, a project the user wants this species to have (when a stem may branch, at which angles, how a branch competes with a longer stem), and the look of the whole plant, few long stems or bushy.
- **To check, from GF8:** over a wide range of flower and seed prices no lone, watered plant blooms with fewer than about 4 leaves, and every one blooms within its life. Seedlings under a dense canopy may stay without flowers.
- **Renderer records** for stems and flowers, in a layout of their own; the leaf layout stays (moved here from Phase 1).
- **Tilt of a flower** (GF26): a new field of `F` with its slider. The light map takes a flower as level; decide whether the tilt counts there too (at 30 degrees a disc shows 13% less area from above).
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

The grass takes over blind seeds (GF10), water by worth (GF11) and reproduction as its goal (GF5), so that all species share one set of rules. It also takes over GF27: a grass plant may lose every leaf and grow again from its tips and side buds. New shoots come whenever they pay, in a healthy plant or a dying one, without a rule for either (the user). To settle in its grill: which places of a grass shoot outlive its leaves (today they go with the leaf, and the last leaf never drops, GM13), and what a leafless shoot costs, as it has no stem piece whose upkeep would end it. Roots cost water to keep from here on (GF27). The grass can drop a leaf before its blade has any area, as it then looks worthless (5 of 40 random settings, never at the presets); plants with stems or flowers are guarded against it in `dropOrgans`, and the grass gets the same guard here. This changes how it grows on purpose:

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
