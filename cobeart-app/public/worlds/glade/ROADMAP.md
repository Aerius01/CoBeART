# Glade growth engine roadmap (GE)

Load the `orchestrate` skill before any implementation work. The user names the phase to run.

**Roadmap ID:** `GE`. Scope: replace Glade's shared grass recording with plants that grow live, organ by organ, from rules that belong to their species. Ends when engine-grown grass replaces today's grass. Decisions are numbered `GE1`, `GE2` and so on.

**Status (2026-12-23):** complete. All three phases are merged; engine-grown grass has replaced the old grass. The next roadmap, the economy for the grass (see "Deferred"), starts from `main` at the commit that adds the Phase 3 outcomes.

**Sources:**
- `BRIEF.md` in this folder is the source of truth for behaviour. It describes the engine grass since the start of Phase 3.
- Completed roadmaps are archived locally in `implementation/glade/archive/` (gitignored, so absent from worktrees; quote what a brief needs): `GLADE_ROADMAP.md` (`GL`, simulation), `PLANTS_ROADMAP.md` (`GP`, grass model, bake and renderer), `GRASS_ROADMAP.md` (`GG`, grass in the world). `GL` and `GP` both number decisions `G1` upwards: cite them as "GL G46" or "GP G70".
- Organ-level drawing was first considered in `implementation/glade/topology_review/ALTERNATIVES.md`, option (c).

## The idea

A plant is an economy, an organ is a project it can build, and a species limits what its plants can build. The growth rules offer the legal places, a decision rule picks what to build, and the plant's string of symbols records the result. Each organ symbol draws one prefabbed organ at its anchor. A reduced form of the economy in `/home/david-james/Desktop/24-economy-simulator` (C#, local) replaces the decision rule in a later roadmap: its ideas are borrowed, not its code.

## Project facts

- **Worktree base:** `.claude/settings.local.json` sets `worktree.baseRef: "head"`. An agent's worktree starts from the HEAD of the folder the orchestrator's shell is in.
- **Ports:** `3000 + 100 * phase + wp`; 3000 is the orchestrator's. Start a hub with `PORT=<port> node server.js` from `cobeart-app/` and stop it by PID.
- **Worktrees:** run `npm ci` in the worktree's `cobeart-app/` before tests or a hub. `dev/out/` is gitignored.
- **Browser checks:** the Playwright MCP browser is not installed here. Use `playwright-core` from the npx cache with headless Chromium and `--use-angle=gl-egl --ignore-gpu-blocklist`. This laptop gives every program the Intel GPU unless it asks for the NVIDIA RTX 4070, so set `__NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia` for speed figures and check the GPU name. Screenshots go under the repo's `.playwright-mcp/`. The frame time that counts is measured by the user in Electron on the NVIDIA GPU (`npm start` asks for it); the Brave Snap could not be shown to use that GPU. A window hidden with `show: false` draws no frames.
- **Browser target:** Chromium only (GP G67).
- **Files no WP edits:** `ROADMAP.md`, `BRIEF.md`, `CLAUDE.md`.
- **Gate commands**, from the repo root unless noted, each capped with `timeout`:
  - `cd cobeart-app && npm test`
  - `node scripts/fitness.mjs` and `node --test scripts/fitness.test.mjs`
  - `~/miniconda3/envs/splat-env/bin/python -m pytest` on `dev/organ/tests` and `dev/vat/tests`, and `-m flake8` on `dev/organ` and `dev/vat`, when Python tools change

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

Phase 1 grill (2026-12-22):

- **GE22 Plant values live in a per-plant table.** A leaf record holds its plant's index; the shader reads position, rotation, size, lean and wind from a small float texture uploaded every frame. Leaf records are uploaded when they change; the benchmark uploads all of them every frame, as the worst case.
- **GE23 Emergence is slide and shorten.** A leaf record carries its enclosed length. The blade starts that far above its own collar and is scaled uniformly to its free length; a fully enclosed blade is not drawn. Emerging blades look narrower than in the bake, to be judged at the gate.
- **GE27 A leaf record carries its sheath length as an offset** (found in 1.1). Today's sheath length varies separately from the blade's (own jitter, and a ratio that changes with rank), so scaling one leaf by its blade length put blades up to 15 mm off along the shoot. `sheath_offset_m` corrects it (maximum 3.1 mm). It replaces the per-leaf cross-section twist, which one shared shape cannot reproduce without the midrib and which is worth at most about 3 mm.
- **GE24 Texture files:** per variant `<variant>_healthy.png` and `<variant>_withered.png`, 128 x 1024 RGBA, plus `variants.json`. One image serves both sides of the leaf; the shader lightens the underside.
- **GE25 Pass mark:** a steady 60 fps in Brave with 3,500 full clumps and wind on, at no more than 12 ms GPU time per frame. Between 12 and 16.7 ms it is discussed with the user. Measured in Electron instead (see Outcomes).
- **GE28 The 24-vertex leaf at 4x MSAA is used** (gate, 2026-12-23): on the NVIDIA GPU the lighter mesh and 2x MSAA gain nothing that is needed.
- **GE26 Two leaf meshes are measured:** 24 vertices (blade segments 6, cross 2, sheath rows 1) and 15 (blade segments 3).

Phase 2 grill (2026-12-23), backed by a throwaway simulation of the plant economy:

- **GE29 Draw first, then save up** (amends GE9). The weighted draw runs over all legal places, not only the affordable ones; the plant then saves until it can pay for the drawn build. It draws again if that place disappears. With GE9's order the cheapest build was always the first affordable one, so weights from 0.03 to 1 all gave 14 to 16 shoots. **This is a stand-in** (user): the economy will handle it through costs and yields, by discounting each project's future yield to a present value, as `Economy/Actions/` of the economy simulator does. The decision step therefore stays behind one function.
- **GE30 Starvation takes the oldest leaf of each shoot first** (sharpens GE12). Upkeep is paid youngest first over the whole plant; in a shoot with unpaid leaves only the oldest living leaf wilts, the others wait unharmed. With all unpaid leaves wilting, half the plant died within 1.3 s of a cut; one per shoot takes 3 to 5 s.
- **GE31 A partly wilted leaf keeps its damage** when its plant is fed again. It stops wilting and does not turn green.
- **GE32 No old age for grass** (narrows GE4). Leaves die only from shortage. A full plant is nearly still: it replaces a leaf now and then, when a surplus pays for one more than it can keep. A lifespan can become a species value later.
- **GE33 A leaf is paid for when it starts,** and then extends fully unless it starves. There is no half-built state.
- **GE34 Cost and upkeep follow leaf length.** A full-size leaf costs 1/20 E, giving about 30 leaves on a full plant of 1 E. Full size is `absorb_max / upkeep`, in E.
- **GE35 A fixed reserve of about two full leaves** (0.1 E). A plant with a full reserve takes only its upkeep. A reserve below the dearest organ is a faulty species, since that organ could never be built.
- **GE36 Any shoot can grow side shoots,** with half the weight per generation (a species value).
- **GE37 A dying leaf's share is prepaid upkeep** (details GE13): the next younger living leaf on the shoot holds it and spends it on its own upkeep first. With no younger leaf it goes to the reserve.
- **GE38 The engine writes the renderer's 16 floats per leaf** into a `Float32Array` (GE3), without objects per frame. A test holds the layout equal to `writeLeaf`.
- **GE39 The page starts with standing rates,** with a button for walking. In the simulation 90% of full size took about 15 s standing and 4 s walking.

**After the user's first look at the plant page** (they chose the look from four rendered variants; a cut plant regrew with 59% of its leaves less than 2 mm above the previous one of their shoot):

- **GE40 Leaves climb:** past the rank plateau (5) the sheath grows by `leaf_rise_mm` (6) per rank, before the shoot's size factor and the jitter. A leaf's cost and size do not change.
- **GE41 Old shoots slow down:** an apex offers its leaf with weight `leaf_weight * ageing_factor ^ max(0, rank - 5)`, `ageing_factor` 0.6. Defaults change to `side_weight` 0.2 and `generation_factor` 1. This is a weight, not a limit (GE8).
- **GE42 Side shoots stand clear and point outward:** the distance to the parent's base is `crown_spacing_mm` (6.5) times 1 + 0.5 per round of side shoots. A shoot at the plant's origin keeps today's directions, a round being 4 ranks. A side shoot's own side shoots point away from the plant's origin, turned by the spread (50 degrees, jittered) to one side for odd and the other for even bud ranks, a round being 2 ranks. Simulated over 40 plants after a cut and regrowth: stems overlapping at the base fell from 90% to 9%. Under repeated starving and feeding the clump creeps from its place, about 12 cm in 10 minutes of 20 s fed and 3 s cut, because regrowth comes from the outer shoots. The user accepted this: such cycles are unlikely for one plant, and some creep looks wilder.
- **GE43 Round sheaths:** the full leaf mesh has 5 vertices across (40 in all) instead of 3, whose rolled-up edges met and made a flat double strip. The 15-vertex mesh stays as it is, and today's whole-clump grass too. Speed is measured again with the Phase 1 bench.

Phase 3 grill (2026-12-23), backed by a throwaway simulation of the new plants on Glade's ground:

- **GE44 Both presets start with the plant page's rates** (GE39). Standing clumps fill in over about 15 s (today's take about 4 s); the glade widens as fast as today (r90 2.8 m after 30 s). A walking trail thins leaf by leaf: half the clumps still show 5 s after the foot leaves, only sprouts after 10 s. Both are starting points for the tuning at the gate.
- **GE45 The grass values are Glade parameters:** `params.grass` holds all of `GRASS_VALUES`, per preset, in a panel folder `grass` and in the `D` dump. They replace `r`, `r_maintain`, `decline_rate` and `seed_energy`.
- **GE46 A plant feeds and blocks seeds where it was sown,** even if its clump has crept.
- **GE47 One simulation state, changed in place.** The second buffer goes: nothing read it.
- **GE48 Plants draw from the ground every simulation step,** in two passes, oldest first: upkeep for all, then what fills the reserve. The energy is held for the plant until its next engine step.
- **GE49 The leaf check page compares with a frozen capture** of the old renderer's vertices, made once before that renderer is deleted.
- **GE50 The wind demo and the Blender plant** (`dev/wind-demo.html`, `dev/wind/`, `dev/grass/`, `dev/assets/`) are deleted with the old chain. The user's untracked `dev/out/` is left alone.

## Phase 1: Leaves drawn one by one (speed test)

At the end of this phase a dev page draws thousands of separate leaves arranged as grass clumps, and the user knows whether the approach is fast enough. **It decides whether the roadmap continues (GE20).** Nothing in the world changes.

**Facts:**
- Today's clump has 46 lifetime leaves, 29 alive when full grown, at 24 vertices each. A live vertex cost about 3.0 ns and a hidden one 1.6 ns on the user's machine (GP G69), so 100,000 leaves would take about 7 ms if separate instances cost nothing extra. That extra cost is the unknown: small instanced meshes can be slow on a GPU.
- Every leaf follows the same age curves for size, unroll, angle and arch (`dev/lpy/grass.lpy`, `leaf_o`), and width against length is nearly constant (0.067 at rank 1, 0.065 at the plateau). So one leaf baked over its age can be scaled uniformly.
- A leaf is not fully independent: its blade emerges from the older sheaths around it (`emergence_heights` in `dev/plant/grass_geometry.py`), so an instance must carry an emergence value or accept an approximation judged by eye.
- The baked UVs are not uploaded today, and their `v` counts mesh rows, not length, so a texture would be stretched unevenly along the leaf.
- Cut-out transparency is drawn with `discard`, which can cost speed, so the test must use the textures.

**Measured on the seed 1 clump at 12 P:** 29 live leaves; 11 have more than 5% of the blade enclosed, 7 more than 25%, 4 all of it. 14 have started to senesce, 10 of them are more than half withered.

### Interface between 1.1 and 1.2

- **Leaf frame:** metres, shoot base at the origin, shoot axis +Z, leaf azimuth 0 (the blade leans toward +X), arch axis `side` = (0, 1, 0). The reference leaf (scale 1) has the plateau sizes without jitter: sheath 0.08, blade 0.20, width 0.013. Twist 0, no enclosing sheath.
- **Bakes:** `assets/organs/grass_leaf.vat.glb` (24 vertices) and `assets/organs/grass_leaf_light.vat.glb` (15), species `grass_leaf`, `species_version` 1, one organ. Stages are ages from 0 to 7 P in steps of 0.25 (at 7 P the sheath radius has stopped growing). Blocks, with the meanings of `dev/plant/grass_vat_profile.md`: `position`, `normal`, `organ`, `kind`, `s`, `uv`, and per stage `collar`, `direction`, `arch`, `sheath_length`. New per stage: `blade_length` (m). `species_params` has `params` (the decline externs), `geometry` (with `collar_bend`) and `v_collar`.
- **UV:** `u` 0 to 1 across the leaf; `v` = `v_collar * f` on the sheath (height fraction `f`) and `v_collar + (1 - v_collar) * s` on the blade, with `v_collar` = 0.08 / 0.28. v = 0 is the first row of the PNG file.
- **Textures:** `assets/organs/grass_leaf/` with the PNGs and `variants.json`: `{"size": [128, 1024], "v_collar": ..., "variants": ["<name>", ...]}`. Plain (not premultiplied) alpha; colour continues under transparent pixels so that smaller mip levels do not fringe.
- **Reference clump:** `dev/organ/clump.json`, today's seed 1 clump at 12 P as leaf records: `id`, `base` (3, m), `axis` (3, unit), `azimuth_rad`, `angle_offset_rad` (the leaf's angle minus the reference leaf's at that age), `scale` (blade length over the reference's at that age), `sheath_offset_m` (own sheath length minus `scale` times the reference's at that age, clump metres), `age`, `enclosed_m` (emergence height minus own sheath length, clump metres, not capped), `health` (1 - senescence), `fade`, `phase`.
- **Placement of a leaf:** scale; raise the blade by `sheath_offset_m` and a sheath vertex by `s * sheath_offset_m` along the shoot axis (GE27); slide and shorten the blade (GE23), whose start is the midrib vertex of blade row 0 (`collar`); turn the blade about `side` at its raised start by the angle offset; rotate by the azimuth about +Z; apply the minimal rotation taking +Z onto the shoot axis (`decline.to_tiller_frame`); move to the base. `dev/organ/` holds this as a tested Python function, the reference for the shader.

### 1.1 Single-leaf bake and stand-in textures (Sonnet, wave 1)

- **Owns:** new `dev/organ/` with its tests, new `assets/organs/`
- **Scope:**
  - Bake the leaf as above, reusing `leaf_rows` of `dev/plant/grass_geometry.py`, the normals of `dev/plant/bake_grass_vat.py` and `dev/vat/vat_writer.py`. The age curves of `leaf_o` in `dev/lpy/grass.lpy` become a pure function in `dev/organ/`, since L-Py is deleted later (GE21).
  - The reference clump and the placement function.
  - A generator for stand-in textures: at least 4 variants, at least one with a split tip and one frayed, in today's colours (`LEAF_TOP`, `STEM`, `BROWN_TOP`, `BROWN_STEM` of `render/grass/shader.mjs`). PNG written with the standard library (Pillow is not installed).
- **Must pass:**
  - The age curves equal an L-Py export with all jitters 0 at ages across 0 to 7 P (1e-6).
  - Each placed leaf of the clump is compared with `leaf_rows` on the organ table, vertex by vertex. Unenclosed leaves: median at most 2 mm, maximum at most 8 mm. Fully enclosed leaves have zero blade area. Partly enclosed ones are reported.
  - A leaf with azimuth, tilted axis, angle offset and scale all non-zero matches `leaf_rows` built with those values, so a wrong sign or rotation order fails.
  - `v` is proportional to the leaf's length parameter within each region and continuous at the collar; both images of every variant exist at the stated size and have alpha; generated files are byte-identical on a second run and equal the committed ones; both bakes parse with `render/grass/vat.mjs`.

### 1.2 Organ renderer and speed page (Sonnet, wave 2)

- **Owns:** new `render/organ/`, new `render/glsl.mjs`, `render/gl.mjs`, `render/grass/shader.mjs` and `render/grass/renderer.mjs` (only to share code, below), new `dev/organ-bench.html`, new `dev/organ-check.html`, new `cobeart-app/test/glade-organ-*.test.js`
- **Uses:** everything in the interface above, from 1.1:
  - `dev/organ/placement.py` `place_vertex`: the ordered steps the shader follows for a healthy leaf.
  - `dev/organ/clump.json`: `{"leaves": [record, ...]}`, 29 records with the field names of `LeafRecord`.
  - Variants in `variants.json` order: `pointed`, `split_tip`, `frayed`, `torn`.
  - A leaf older than 7 P uses the last stage.
  - The angle offset turns the blade rigidly, without today's ramp over the first 15% of the blade (at most 2.7 mm at 0.3 rad); accepted.
- **Scope:**
  - Shared code moves instead of being copied: `createGpuTimer` to `render/gl.mjs`; the GLSL the leaf needs (`rotateAbout`, the look and chord functions of the decline port, `octDecode`) to `render/glsl.mjs`, imported by both shaders.
  - One instanced draw per organ type; an instance is one living leaf with 16 floats: base xyz and scale; shoot axis x, y (z >= 0 follows), azimuth, age; health, fade, enclosed length, wind phase; plant index, variant, angle offset, sheath offset. Packing and the plant table layout are pure, tested modules.
  - Per-plant table (GE22), wilting by health (`leafLook`), healthy and withered texture blended by health, cut-out, dithered fade and the existing wind, including the plant's lean spring.
  - The bench page fills the floor with the reference clump, with count, health, wind, mesh and view adjustable. `?bench` measures today's renderer, the 24-vertex leaf and the 15-vertex leaf at 1,000, 2,000, 3,500 and 5,000 plants with wind on, plus a half-withered case at 3,500, and reports GPU ms, CPU ms and fps with canvas size and GPU name in a copyable table.
  - The check page compares, by transform feedback, the leaf shader's vertices before wind with today's `capture(t_end, 1)` on the same clump (both meshes have the same vertex order per leaf).
- **Must pass:**
  - The assembled grass shader sources are byte-identical to those at the phase base; `grass-check.html` still passes.
  - Check page: unenclosed leaves within median 3 mm and maximum 10 mm, senescent ones included; no visible vertices for a fully enclosed blade.
  - With the same plants, seed, wind and time, both renderers' screenshots show clumps of the same place, orientation, size and lean, in calm and strong wind.
  - `npm test` and fitness; clean console; screenshots of a close-up and of a full floor next to today's grass; benchmark numbers from headless Chromium, marked as orientation only.

**Phase gate:** the user runs the benchmark in Brave (exact URL in the hand-over) and judges the look (GE20, GE25).

## Phase 2: The growth engine and its single-plant page

At the end of this phase the user can watch one grass plant grow, starve and recover on a page with sliders. The world still shows today's grass.

### Interface between 2.1 and 2.2

**Modules:** `engine/species.mjs` (types, `SpeciesError`, `validateSpecies`), `engine/plant.mjs` (`createPlant`, `demand`, `stepPlant`, `plantEnergy`, `plantString`, `leafCount`), `engine/decision.mjs` (`chooseBuild`), `engine/pose.mjs` (`poseLeaves`, `emergenceHeight`). They import nothing outside `engine/` except `sim/rng.mjs`.

**Species definition:** a plain object. Amounts are arrays with one number per entry of `resources`.

```
{ name, resources: ['energy'],
  absorb_max: [E/s], reserve_max: [E], phyllochron_s, shoot_lean_deg,
  organs: { leaf: { cost: [E], upkeep: [E/s], wilt_s, fade_s, transfer_share, variants,
                    reference: { sheath_m, blade_m, elongation_age } } },
  axiom(draw) -> Build,
  rules: { <kind>: (symbol, ctx) -> Build | null } }
```

- `cost` and `upkeep` are for a leaf of size 1; a leaf symbol's own are these times its `size` (at most 1).
- `variants` lists the texture variant names in `variants.json` order; a leaf's `variant` is an index into it.
- `Build` is `{ action, weight, cost, produce(draw) -> Symbol[] }`. `draw()` gives the plant's next number in [0, 1). A paid build replaces its symbol by the produced ones: that is the rewriting step.
- `ctx` is `{ species, shoot, newestRank, newestAge }`: the symbol's shoot with the rank and the age in phyllochrons of its newest leaf.

**Symbols** (`kind` and parameters). The engine knows `S`, `L`, `[` and `]`; every other kind belongs to the species and must have a rule.
- `S` shoot: `order` (0 is the main shoot), `base` [x, y, z] m, `azimuth`, `splay` (rad from vertical).
- `L` leaf: `rank`, `size`, `azimuth`, `angle_offset`, `scale`, `sheath_m` (own full sheath length), `phase`, `variant`. The engine adds `birth`, `health`, `credit`, `death` and a sequence number.
- A shoot's symbols run from its `S` to the end of its bracket; a side shoot sits in brackets inside its parent's part.

**Step:** `stepPlant(plant, species, taken, dt)` changes the plant in place and returns `{ consumed, births, deaths }` (`consumed` per resource). In order:
1. Add `taken` to the reserve and `dt` to the plant's time, and `dt / phyllochron_s` to its `clock`, the plant's age in phyllochrons. A leaf's `birth` is on that clock, so changing the rates never re-ages a leaf.
2. Pay upkeep for `dt`, youngest leaf first over the whole plant (GE12), each from its own credit, then from the reserve. A leaf's missed fraction is the unpaid part of its upkeep.
3. In each shoot, the oldest living leaf loses `dt / wilt_s` times the largest missed fraction among the shoot's living leaves (GE30). Health never rises (GE31).
4. A leaf at health 0 dies: `transfer_share` of its cost and its remaining credit go on as in GE37, the rest is consumed. The species symbols right after it, up to the next `L` or bracket, go with it (its bud). It stays in the string, fading over `fade_s`, and is removed at the start of the first step after that.
5. A shoot without living leaves loses its species symbols (apex, buds) and never grows again; its side shoots live on. Once its leaves are removed too, its `S` and brackets go and its side shoots move up in the string. A plant without living leaves is dead: what it still holds is consumed, it demands nothing, and it is `gone` once its last leaf has faded.
6. Build (GE29): `chooseBuild` until nothing is legal or the chosen build cannot be paid. The choice is kept between steps.

- `plantEnergy(plant, species)` returns one number per resource. `leafCount(plant)` counts every leaf in the string, fading ones included: the most records `poseLeaves` writes. `emergenceHeight(own, sheaths, fades, count)` reads the older leaves from the first `count` entries of two arrays.
- Readable plant fields: `reserve` (array), `time`, `dead`, `gone`. Symbols are flat objects.
- A build costs at least the summed cost of the leaves it produces (else `SpeciesError`); any excess is consumed.
- `demand(plant, species, dt)` is, per resource, `min(absorb_max * dt, max(0, reserve_max - reserve) + upkeep of the living leaves * dt)`; the caller passes what the ground gave.
- `createPlant(species, seed, energy)` pays and builds the axiom at once, so a plant always starts with a leaf; it throws if `energy` cannot pay.
- **Energy:** `plantEnergy` = reserve + credits + costs of the living leaves. For every step `taken = change of plantEnergy + consumed`.

**Pose:** `poseLeaves(plant, species, alpha, plantIndex, out, index)` writes every leaf of the string from record `index` on and returns the next index. `alpha` in [0, 1] runs from the state before the last step to the state after it, so nothing jumps when a step lands: ages, health and fade are interpolated, and a leaf not yet born at that moment is not written.
- `age` is the posed clock minus `birth`, in phyllochrons. Extension `e = smoothstep(age / elongation_age)`. Own sheath `sheath_m * e`; `sheath_offset = own sheath - scale * reference.sheath_m * e`.
- `enclosed = h - own sheath`, with `h` the emergence height of `emergence_heights` in `dev/plant/grass_geometry.py`, over the older leaves of the shoot, dead ones weighted by 1 - fade.
- A shoot leans outward along its azimuth by `shoot_lean_deg` times 1 minus the average health of its leaves, each weighted by `e * (1 - fade)` so births and removals do not make it jump (GE14). The axis never points below horizontal.
- Side shoots are rooted at their own base and do not lean with their parent.

### 2.1 Engine (Sonnet, wave 1)

- **Owns:** new `engine/`, new `cobeart-app/test/glade-engine-*.test.js`
- **Scope:** the interface above, with a small test species inside the tests. `validateSpecies` throws `SpeciesError` naming the species and the field (GE6), for missing, unknown, non-finite and out-of-range fields, arrays of the wrong length, missing or non-function rules, and `reserve_max` below the leaf's `cost`. A rule that returns a bad build (no positive cost, a cost above `reserve_max`, a negative weight, a produced symbol without a rule or with a non-finite parameter) throws `SpeciesError` too.
- **Must pass**, as tests over at least 10 seeds where randomness matters:
  - The same seed and feeding give the same string and records; different seeds give different strings.
  - The energy equation holds for every step to 1e-9 through growth, starvation, recovery and death, with varying `dt` and partly served demand.
  - Under constant supply the living size settles within 10% of `absorb_max / upkeep`, and doubles when `absorb_max` doubles.
  - Weights matter: the average number of shoots is clearly higher with a side-shoot weight of 1 than with 0.03. A chosen build is kept until paid, and drawn again after its place is gone.
  - Starvation: in every shoot leaves die in birth order; at any moment at most one living leaf per shoot has health below 1; damage stays after feeding resumes; a dead leaf never recovers; a plant that lost leaves grows new ones once fed.
  - Transfer: exact amounts in a case computed by hand, with and without a younger leaf.
  - The string stays bounded over 10 minutes of alternating feeding and shortage.
  - Pose: records equal those of `writeLeaf` for the same values; `emergenceHeight` reproduces `enclosed_m` of every leaf in `dev/organ/clump.json` (1e-6); sampled at 60 Hz with steps at 6 Hz, through births, deaths and removals, no value of a leaf jumps.
  - Each kind of faulty species and faulty build is rejected with the species and field named.
  - `npm test` and fitness. The report gives step and pose times for 3,500 full plants of about 30 leaves.

### 2.2 Grass species and single-plant page (Sonnet, wave 2)

- **Owns:** new `species/grass.mjs`, new `dev/plant.html`, new `cobeart-app/test/glade-species-*.test.js`
- **Scope, species:** `GRASS_VALUES` (metadata like `PARAMS`: key, default, range, step, unit, description), `GRASS_RATES` (`standing`: `absorb_max` 0.15, `upkeep` 0.15 per E of leaf, `phyllochron_s` 0.33; `walking`: 1.5, 1.5, 0.16, just under one engine step) and `createGrass(values)`, which returns a validated species.
  - Angles, sizes, rank progression, shoot positions and jitters come from `dev/lpy/grass.lpy`. A leaf's `size` is its unjittered blade length over 0.20 m; the jitter changes its look, not its cost.
  - Kinds `A` (apex: offers the next leaf once the newest is one phyllochron old; produces leaf, bud, apex) and `B` (bud in a leaf's axil: offers a side shoot once the shoot has `TILLER_DELAY` = 3 younger leaves; dies with its leaf).
  - A side shoot's base is its parent's base moved by the crown radius along its azimuth. Weights: leaf 1, side shoot 0.1, times 0.5 per generation. (Placement and weights were replaced by GE41 and GE42.)
- **Scope, page:** one plant or a row of seeds; sliders for the species values, supply (0 to 1 of demand), speed, seed and wind; buttons for standing, walking and restart; top and oblique view with zoom; the string, reserve, leaf and shoot counts and energy of the selected plant; a switch that shows today's grass beside it. Species sliders act on the living plant.
- **From 2.1** (`d2f18ce`):
  - `createPlant` takes its energy as an array. `births` and `deaths` are counts.
  - A dead plant must be stepped until `gone`, or its last fade never ends.
  - A species with `upkeep` 0 grows without limit, so no slider may reach it.
  - `test/helpers/glade-engine-species.js` holds a small test species and the feeding helpers.
- **Must pass:** species tests (valid definition, about 30 leaves at the default rates, every slider's ends valid or rejected with a clear message); clean console; screenshots of growth, full size, starvation and recovery for several seeds, next to today's grass at similar sizes.

### 2.3 Growth rules after the user's look (Sonnet, wave 3)

- **Owns:** `species/grass.mjs`, `test/glade-species-*.test.js`
- **Scope:** GE40 to GE42, with `leaf_rise_mm`, `ageing_factor` and `crown_spacing_mm` as further values with sliders.
- **Must pass:** hand-computed sheaths, weights and positions; stems per plant and overlap at the base near the simulated values over 40 seeds; growth times of both presets reported; `npm test`, fitness.

### 2.4 Round sheaths (Sonnet, wave 3)

- **Owns:** `dev/organ/`, `assets/organs/*.glb`, `dev/organ-check.html`, `dev/organ-bench.html`, `test/glade-organ-*.test.js`
- **Scope:** GE43. The check page compares the vertices both meshes share.
- **Must pass:** the organ tests and `organ-check.html`; the 15-vertex bake byte-identical; the cross-section of the sheath is not flat (a test that fails on the old mesh); bench numbers, old against new.

**Phase gate:** the user judges the plant and its variety on the page.

## Phase 3: Engine-grown grass in Glade

At the end of this phase Glade grows only engine grass, in both presets, and the old chain is gone.

**Before the WPs (orchestrator):** update `BRIEF.md` (Plants, Rendering, parameters, layout) and commit it as the WP base.

### Interface of 3.1

- **Parameters:** `GladeParams` loses `r`, `r_maintain`, `decline_rate` and `seed_energy`, and gains `grass`, a frozen object with exactly the `GRASS_VALUES` keys. `PRESETS.walking.grass` is `{...grassDefaults(), ...GRASS_RATES.walking}`, standing likewise. `validateParams` checks it by building the species (its `SpeciesError` passes through) and keeps the rule that a cell at `E_spawn_min` can pay `grass.seed_energy`. `PLANT_MAX` and `V_DEAD` go unless something outside the old chain needs them.
- **State:** the pool keeps `x`, `y`, `id`, `seed` (typed, ascending id) and gains `plant` (array of engine plants) plus typed per-slot values: energy `held` since the last engine step, time `owed` since then (s), and what the draws need of the plant between engine steps (living size, estimated reserve), so that a draw reads no plant object. `energy` and `peak` go. `resetState(params, arena)` returns `{ state, scratch }`; `step(state, foot, params, species, scratch)` changes `state` in place and returns `{ deposited, consumed, spawned, decayed }`. `cloneInto` goes.
- **Species:** built from `params.grass` once per committed change by the caller, never per step.
- **Order in a step:** deposit, diffuse, spill, decay, feed, spawn. In feed:
  1. Pass 1, oldest first, every living plant draws the upkeep of its living leaves for `dt`; pass 2 draws `min(absorb_max * dt - upkeep, max(0, reserve_max - estimated reserve))`, never negative. If `absorb_max * dt` is below the upkeep, pass 1 asks only that. Dead plants draw nothing.
  2. The plants whose turn it is run `stepPlant` with their held energy and owed time. The turn is `(id + tick) % n == 0` with `n = max(1, round(1 / (6 * dt)))` and `tick` a counter in the state, so it depends on nothing but the state.
  3. Plants that are `gone` are removed, keeping the order.
- **Energy:** ground + `plantEnergy` of all plants + `held` changes per step by `deposited - decayed - consumed`.
- **Spawning** is unchanged, except that the cell pays `grass.seed_energy`, which `createPlant` receives with the plant's seed.
- **Pose:** `alpha = min(1, owed / (n * dt))` with the same `n`.

### 3.1 Simulation and world (Sonnet, wave 1)

- **Owns:** `sim/`, `params.mjs`, `main.mjs`, `panel.mjs`, `render/renderer.mjs`, `render/grass/field.mjs`, `render/gl.mjs` (the GPU timer only), and their tests: `test/glade-{field,params,plants,scenarios,state,step,grass-field}.test.js`, `test/helpers/glade-sim.js`
- **Scope:**
  - The interface above. Foot, ground and spawning rules stay as they are.
  - `field.mjs` keeps the per-plant wind state and its id merge, and fills the plant table (`createPlantTable`, `writePlacement`) and the leaf records (`poseLeaves`) in arrays that grow by doubling; nothing is allocated per plant or leaf per frame. `renderer.mjs` draws them with `createLeafRenderer` and the 40-vertex leaf.
  - The view's depth range follows the records: leaves climb without a limit (GE40), so a fixed height would cut off old shoots.
  - At start, the species' `variants` must equal those of `variants.json`, else an error naming both.
  - Panel: a folder `grass` built from `GRASS_VALUES`, with the same commit, reject and reload behaviour as the other sliders. Readout: plants, leaves, fps, GPU ms.
  - `createGpuTimer.poll()` drains every finished query and returns the latest valid time.
- **Must pass:**
  - The energy equation at every step (1e-6 relative to the energy in play), over 60 s in both presets, foot still, walking and lifted, with slots removed and added; a test that fails if `held` is lost when a plant dies or is removed.
  - Survival order: on ground that pays half of the upkeep, the older of two plants on the same cells keeps all its leaves while the younger loses its own; growth never takes what another plant's upkeep needs in the same step.
  - Two runs with the same seed over 30 s give equal ground, strings and positions, in both presets.
  - Every plant gets an engine step at least every `n` steps, also after `dt` changes mid-run; steps are spread evenly over ticks.
  - Scenarios, near the simulated values (10%): standing with a still foot at z = 100 mm, 30 s: about 3,000 plants, r90 2.8 m; walking still, 20 s: about 435 plants, r90 1.05 m; walking still, no plant left 20 s after the lift.
  - A preset switch mid-run keeps every plant and its energy.
  - Records: a leaf's record equals `poseLeaves` of its plant and points to its own plant's table row after plants before it are removed; lean and rotation follow the plant.
  - `npm test`, fitness. In the browser with the mouse, NVIDIA GPU: both presets, still and moving, every key, a panel edit accepted and one rejected, `R`, clean console, screenshots. CPU ms per frame split into simulation, pose and upload, and GPU ms, at about 3,500 plants.

### 3.2 Remove the old chain (Sonnet, wave 2)

- **Owns:** `dev/`, `render/`, `assets/`, `engine/pose.mjs` and `species/grass.mjs` (comments and import paths only), `main.mjs` (import paths only), their tests, `.github/workflows/ci.yml` (the Glade steps only)
- **First:** commit the frozen capture (GE49): positions, pivots, axes, browning and opacity of today's clump as `organ-check.html` compares them, with a page or script run whose steps are in the report.
- **Scope:**
  - Delete `dev/lpy/`, `dev/plant/`, `dev/wind-demo.html`, `dev/wind/`, `dev/grass/`, `dev/assets/`, `dev/grass-demo.html`, `dev/grass-check.html`, `assets/grass.vat.glb`, and the whole-clump renderer, shader, instance layout and textures code. Tracked files only: `dev/out/` is not touched.
  - Delete the 15-vertex mesh, its bake option and its loading (GE28).
  - What stays moves out of `render/grass/`, which goes: `render/vat.mjs` (loader), `render/wind.mjs`, `render/field.mjs` (plant wind, table and records); `writePlacement` into `render/organ/leaf-layout.mjs`; `padVertexStages` and `vertexTextureLayout` into `render/organ/`. `GLSL_WIND` becomes plain GLSL text without the whole-plant switch, and the whole-plant fields leave `GLSL_DECLINE_BASE`.
  - `dev/organ/` becomes self-contained: the parts it uses of `grass_geometry.py` (`leaf_rows`, quad winding), `bake_grass_vat.py` (`vertex_normals`, `triangulate`) and `decline.py` move into it. `clump.json` stays as a committed file; its generator and the L-Py comparisons go. The test that the GLSL constants equal the Python decline rule stays, for the leaf shader.
  - `dev/plant.html` loses the switch that shows today's grass; `organ-bench.html` loses today's renderer and the light mesh; `organ-check.html` compares with the frozen capture.
- **Must pass:**
  - `grass_leaf.vat.glb`, every texture and `variants.json` regenerate byte-identical to those at the phase base.
  - The draw program's vertices are unchanged: a capture of the reference clump before and after the WP is equal to 1e-7 m, and so are screenshots of the world for a seeded state with wind.
  - `organ-check.html` passes, and fails when an azimuth sign is flipped in the shader.
  - All gate commands; the CI steps run green locally as written in `ci.yml`; `plant.html`, `organ-bench.html`, `organ-check.html` and the world with clean consoles.
  - `git grep` finds no reference to a deleted file, module or page outside `ROADMAP.md`.

**Phase gate:** the user plays both presets, still and moving, and tunes them. The orchestrator updates the Glade paragraph of `CLAUDE.md`.

**Still open after Phase 3:**
- New leaves come at whole engine steps, so changing the step length changes growth rates in jumps of `phyllochron_s`.
- At `leaf_rise_mm` 20 with few side shoots, long older sheaths can hide whole blades (up to 11% of mature leaves); the defaults show none.

## Deferred (not in this roadmap)

- **What the next roadmaps will have to change in the engine** (Phase 2 structure review): it knows one organ type, read in most of `plant.mjs` and `pose.mjs`; a shoot without living leaves is stripped, so a flower stalk cannot outlive its leaves; a rule returns one offer, so a place cannot offer a leaf or a flower; and an economy needs a yield on `Build`, must replace the save-up rule in `grow` as well as `chooseBuild`, and must drop the shortcut that asks only the pending place.
- **Next: the economy, for the grass** (the user, 2026-12-23; it now comes before the flowering species). Bring the principles of `/home/david-james/Desktop/24-economy-simulator` into the engine more directly, with grass as the first plant that follows them. Ideas are borrowed, not code.
  - **To decide with the user in a grill:** which resources a grass plant has (candidates: ground energy, leaf sugar, others in the ground), and which actions and projects it can take (today: a leaf or a side shoot; candidate: dormancy).
  - **Then:** the orchestrator tunes the costs and yields to something reasonable, and the user judges the result.
  - **Where it starts from:** the weighted draw and the saving of GE29 are a stand-in for discounted project values. A leaf yields nothing today: `absorb_max` is the same however many leaves a plant has. The first item of this list says what `Build`, `grow` and `chooseBuild` need.
- **After that: a flowering species,** the first with competing organ types and with an organ that changes shape as it opens and withers.
- **Painted textures** from the user (GE19).
- **Carried over from GG:** wind gust tuning and hand-driven wind; the wind clock's loss of precision over long runs; on-site size, spacing, `foot_role`, `R` and `input_power`; spacing once more species exist; both feet, audio, an ellipsoid foot field, automatic preset switching.

- **From the Phase 3 reviews, for the flowering species:** turn `GLSL_WIND` into a function once a second organ shader exists; put the seed energy on `Species` (`spawn` reads it from `params.grass`).
- **On-site tuning of both presets** in the arena (the user, 2026-12-23).

## Outcomes

One subsection per phase: commit ids, test results, decisions, lessons, and the next phase's base commit.

### Phase 1 (2026-12-23): target met

**Commits** on `ge-1-leaves`, from `53cdf33`: 1.1 `c8f5d38`, `d0338fd`; 1.2 `6f64c8f`, `a5467d7`, `89be141`, `5101eb9`, `525419a`, `478bf79`; roadmap `e11b75c`, `eb5a070`, `9813d74`; `npm start` on the NVIDIA GPU in the commit before this one.

**Gate, by the user** in Electron, RTX 4070 Laptop, 2100x2100, wind on, 4x MSAA, 3,500 full clumps (101,500 leaves):

| Renderer | GPU ms (draw + resolve) | fps | late % |
|---|---|---|---|
| whole-clump grass | 1.62 | 239 | 0 |
| leaves, 24 vertices | 1.62 | 220 | 0 |
| leaves, 15 vertices | 1.51 | 233 | 0 |

At 5,000 clumps the 24-vertex leaf took 2.25 ms at 185 fps. Rewriting all records cost 1.7 ms of CPU per frame at 3,500. The user judged the look fine.

**On the Intel GPU** (headless, 1920x1080, 3,500 clumps, 4x MSAA): grass 16.3 ms, 24 vertices 15.4, 15 vertices 11.3; at 2x MSAA 11.2, 10.9 and 8.6. MSAA is the largest single cost there. If speed is ever short: precompute the nine bend moments as vertex attributes, use one matrix for azimuth and tilt, drop the third stage row (together about 1 ms on Intel, measured).

**Checks on `478bf79`:** npm 194, fitness 0 violations and its 16 tests, flake8 clean, pytest organ 34, lpy 103, plant 77, vat 57; `organ-check.html` and `grass-check.html` pass; the assembled grass shader sources are byte-identical to `53cdf33`.

**Reviews:** correctness round 1 found 4 defects, round 2 none; structure and optimization once each; final correctness none. Leaf normals have no numeric check, because the grass capture does not write them; they were checked by reading and by screenshots.

**Lessons:**
- Check which GPU a measurement runs on before drawing conclusions. Every figure before the gate came from the Intel GPU.
- Run all suites every round: two plant tests read `shader.mjs` as text and broke unnoticed when only JavaScript had changed.
- Break the thing a check guards and see the check fail. The check page passed with wrong axes and with a reversed slide until each was judged.
- A brief that asked for byte-identical shader text forced a clumsy double switch; ask for an unchanged result instead.
- Fixer model: every fix used Sonnet and none needed rework, although `jev_fix_model.py` said `opus` three times (reach 0.73 to 0.92, mostly for the number of files) and `judge` once; one run failed on the brief's format.

### Phase 2 (2026-12-23): merged

**Commits** on `ge-2-engine`, from `4b3a1c3`: 2.1 `d2f18ce`, `810a9a5`, `59b9483`, `97f3fba`, `731511e`, `07d099f`, `b293442`; 2.2 `68a38c1`, `7baadcb`, `95dbe9f`, `223e4b1`, `5a7d6df`, `6dcfce5`, `b06729f`; 2.3 `4dfc5d4`, `9669e3c`; 2.4 `4b086f3`, `94c32ca`, `0b14023`; the rest are roadmap commits.

**Gate, by the user,** on `dev/plant.html`: a regrown plant crowded its new leaves at the top, sheaths looked folded and stems could not be told apart. GE40 to GE43 answer that, chosen from rendered variants; the user then approved the look.

**Checks on `9669e3c`:** npm 251, fitness 0 violations and its 16 tests, organ pytest 35; `organ-check.html` passed on `4b086f3`.

**Numbers** (defaults, means of 10 seeds at 30 s): standing 34 leaves on 8.6 shoots, 90% of full size in 15.2 s, gone 15 s after a cut; walking 32.7 leaves, 2.4 s, 8.4 s.

**Speed,** Node, i9-14900HX, 3,500 plants grown together, before GE40 to GE43: pose 11.4 to 3.3 ms per frame, a step of all plants 26 to 19.8 ms (one tenth of it per frame), demand 3.1 ms, after the typed snapshot `plant.pose`. With GE40 to GE43 (32.8 leaves and 8 shoots per plant): pose 3.7 to 3.9, step 26.1, demand 3.6, so about 6.7 ms per frame in all. Not measured in Electron.

**Decisions after the grill:** walking `phyllochron_s` 0.16, because 0.17 just missed the 1/6 s step; plant age runs on a clock in phyllochrons, so changing rates never re-ages leaves; an owed build is kept as place and action. Dropped: a running maximum for emergence (0.4 ms, depends on the order of deaths) and stricter checks in the page's script API.

**Review:** correctness twice, structure, optimization, final correctness, and one more on the late changes. The last found the wind bending stems taller than the reference sheath past the lean (fixed) and the creep (accepted).

**Lessons:**
- Simulate a grill's economy before asking: it showed GE9 as planned made the weights useless.
- A rule about where things grow needs a test over many cycles, not one cut.
- Show the user rendered variants side by side; a slider could not have fixed the crowding, and that took minutes to prove.
- Jev flagged both first WPs `opus`; Sonnet with stronger checks did them well. Fixer check: fix 1 `opus` (substance 0.00, reach 0.98, hidden 0.08), fix 2 `opus` (0.01, 0.91, 0.06), fix 5 `judge` (0.00, 0.61, 0.15); my prior choice was Sonnet each time, and all went well. Fixes 3, 4 and 6 and WPs 2.3 and 2.4 were not checked with it.

**Phase 3 starts** from `main` at the commit that adds this section.

### Phase 3 (2026-12-23): merged, roadmap complete

**Commits:** `9f284a9` decisions and brief; `5bfffe8` 3.1; `1c6407d` 3.2; `16a4c9a` and `aee9e44` docs; fixes `c3a2eb8`, `f3e7f6d`, `9b2dde6`, `fb5d347`.

**Checks on `fb5d347`:** npm 222, fitness 0 violations and its 16 tests, root pytest 243, Glade dev pytest 83, flake8 clean; `organ-check.html` passes.

**The user's verdict:** looks great in both presets. The starting values (GE44) stay; tuning follows in the arena.

**Behaviour:** standing 30 s gives 3,030 plants with r90 2.83 m. A walked trail is mostly sprouts about 10 s after the foot leaves and bare by 30 s.

**Speed** (headless Chromium, RTX 4070, 2100x2100, wind on, 3,580 plants, 112,500 leaves, before the last two speedups): 60 fps, CPU 8.8 ms mean and 11.4 p95, GPU 4.0 ms. No readout from Electron was recorded.

**Reviews:** stages A and D found no defect.
- Fixed: two tests that did not check their claim; duplicated pool, step-rate and variant code; the multi-row texture layout; a burst of slow steps when the first leaf went hungry (V8 replaced the leaves' memory layout, now fixed by `LAYOUT_LEAF`); shoot sine and cosine stored in the snapshot.
- Measured and rejected: skipping plants that no longer change (GE22). It gave no measurable gain in Chromium.
- Left as is: `absorb_max`, `upkeep` and `leaf_cost` have valid settings that slow the page badly, since GE8 allows no size limit (walking with `upkeep` 0.02: 33 ms per step).

**Lessons:**
- Let reviewers try each proposal on a scratch copy and measure it: applying the result was then mechanical.
- Rounding in a tested value can hide a wrong formula: choose inputs that make every term exceed the rounding step.
- Check with `ss -ltnp` that an agent's hub is stopped; one report said so wrongly.
- Jev flagged 3.1 and 3.2 `opus` (hidden bug 0.78, 0.83); Sonnet with stronger checks did both well. Fixers, all Sonnet and all fine: fix 1 `judge` (substance 0.13, reach 0.58, hidden 0.12), fix 2 `opus` (0.02, 0.98, 0.50), fix 3 `opus` (0.00, 0.82, 0.28).
