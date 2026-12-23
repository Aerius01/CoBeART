// Consumer side of the single-leaf bake and its textures: the checks, the parameters the leaf shader needs, the
// stage lookup and the texture layouts. Pure module: no DOM, no WebGL, testable in node.

/** @typedef {import('../vat.mjs').Vat} Vat */
/** @typedef {import('../vat.mjs').VatBlock} VatBlock */

export const LEAF_SPECIES = 'grass_leaf';
export const LEAF_SPECIES_VERSION = 1;

/** The decline parameters leafLook reads. */
export const LOOK_PARAM_NAMES = Object.freeze([
  'DECLINE_RESIDUAL', 'SHRIVEL_FRACTION', 'ANGLE_SENESCENT_DEG', 'SHRIVEL_ANGLE_DEG', 'SHRIVEL_ARCH_RAD',
]);

/** Every block the renderer reads: [domain, timing, components, storage]. */
export const LEAF_BLOCKS = Object.freeze({
  position: ['vertex', 'stage', 3, 'f16'],
  normal: ['vertex', 'stage', 3, 'oct16'],
  kind: ['vertex', 'static', 1, 'u32'],
  s: ['vertex', 'static', 1, 'f32'],
  uv: ['vertex', 'static', 2, 'f32'],
  collar: ['organ', 'stage', 3, 'f32'],
  direction: ['organ', 'stage', 3, 'f32'],
  arch: ['organ', 'stage', 1, 'f32'],
  sheath_length: ['organ', 'stage', 1, 'f32'],
  blade_length: ['organ', 'stage', 1, 'f32'],
});

/** Rows of the stage texture (RGBA per row, x the stage). */
export const LEAF_STAGE_ROWS = Object.freeze(['collar xyz, arch', 'direction xyz, sheath_length', 'blade_length, 0, 0, 0']);

const REBAKE = 'regenerate assets/organs with dev/organ/bake_grass_leaf.py';

/**
 * Throws an Error naming the field unless `vat` is a leaf bake of version 1 with every block.
 * @param {Vat} vat
 */
export function checkLeafVat(vat) {
  if (vat.species !== LEAF_SPECIES) {
    throw new Error(`leaf bake: species is ${JSON.stringify(vat.species)}, expected '${LEAF_SPECIES}'; ${REBAKE}`);
  }
  if (vat.speciesVersion !== LEAF_SPECIES_VERSION) {
    throw new Error(`leaf bake: species_version is ${JSON.stringify(vat.speciesVersion)}, this renderer reads ` +
      `${LEAF_SPECIES_VERSION}; ${REBAKE}`);
  }
  if (vat.frame?.up !== '+Z' || vat.frame?.unit !== 'm') {
    throw new Error(`leaf bake: frame is ${JSON.stringify(vat.frame)}, expected {up: '+Z', unit: 'm'}; ${REBAKE}`);
  }
  if (vat.organCount !== 1) {
    throw new Error(`leaf bake: organ_count is ${vat.organCount}, expected 1 (one leaf); ${REBAKE}`);
  }
  for (const [name, [domain, timing, components, storage]] of Object.entries(LEAF_BLOCKS)) {
    const block = vat.blocks.get(name);
    if (!block) throw new Error(`leaf bake: block '${name}' is missing; ${REBAKE}`);
    const got = [block.domain, block.timing, block.components, block.storage];
    const want = [domain, timing, components, storage];
    if (got.some((value, k) => value !== want[k])) {
      throw new Error(`leaf bake: block '${name}' is ${got.join(' ')} (domain timing components storage), expected ` +
        `${want.join(' ')}; ${REBAKE}`);
    }
  }
}

/**
 * @typedef {object} LeafParams
 * @property {Record<string, number>} decline the LOOK_PARAM_NAMES by name
 * @property {number} collarBend geometry.collar_bend
 * @property {number} vCollar v of the collar in the textures
 * @property {number} stemHeight m, the reference leaf's full sheath length (the wind's stem height)
 */

/**
 * @param {Vat} vat a leaf bake (checked with checkLeafVat)
 * @returns {LeafParams}
 */
export function leafParams(vat) {
  const species = /** @type {Record<string, any>} */ (vat.speciesParams);
  const positive = (/** @type {unknown} */ value, /** @type {string} */ name) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || !(value > 0)) {
      throw new Error(`leaf bake: ${name} must be a finite number > 0, got ${JSON.stringify(value)}; ${REBAKE}`);
    }
    return value;
  };
  /** @type {Record<string, number>} */
  const decline = {};
  for (const name of LOOK_PARAM_NAMES) {
    const value = species?.params?.[name];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`leaf bake: species_params.params.${name} is missing or not a finite number; ${REBAKE}`);
    }
    decline[name] = value;
  }
  positive(decline.SHRIVEL_FRACTION, 'species_params.params.SHRIVEL_FRACTION');
  const sheath = /** @type {VatBlock} */ (vat.blocks.get('sheath_length')).raw;
  return {
    decline,
    collarBend: positive(species?.geometry?.collar_bend, 'species_params.geometry.collar_bend'),
    vCollar: positive(species?.v_collar, 'species_params.v_collar'),
    stemHeight: positive(sheath[sheath.length - 1], 'the last sheath_length'),
  };
}

/**
 * @typedef {object} StageLookup
 * @property {number} first age of stage 0, P
 * @property {number} perStage stages per P
 * @property {number} last index of the last stage
 */

/**
 * The shader finds a stage by one division, so the stages must be evenly spaced.
 * @param {ArrayLike<number>} stageTimes
 * @returns {StageLookup}
 */
export function stageLookup(stageTimes) {
  const n = stageTimes.length;
  if (n < 2) throw new Error(`leaf bake: needs at least 2 stages, got ${n}; ${REBAKE}`);
  const step = (stageTimes[n - 1] - stageTimes[0]) / (n - 1);
  for (let k = 0; k < n; k++) {
    if (!(Math.abs(stageTimes[k] - (stageTimes[0] + k * step)) < 1e-9)) {
      throw new Error(`leaf bake: stage_times must be evenly spaced; stage ${k} is ${stageTimes[k]}, expected ` +
        `${stageTimes[0] + k * step}; ${REBAKE}`);
    }
  }
  return { first: stageTimes[0], perStage: 1 / step, last: n - 1 };
}

/**
 * The stage pair of a leaf age, clamped to the first and last stage. A JavaScript reference of the lookup in
 * leaf-shader.mjs, used by dev/organ-check.html; the shader does not call it.
 * @param {StageLookup} lookup
 * @param {number} age P
 * @returns {{i0: number, i1: number, w: number}}
 */
export function leafStagePair(lookup, age) {
  const at = Math.min(Math.max((age - lookup.first) * lookup.perStage, 0), lookup.last);
  const i0 = Math.floor(at);
  return { i0, i1: Math.min(i0 + 1, lookup.last), w: at - i0 };
}

/**
 * @typedef {object} VertexTextureLayout
 * @property {number} width texels per row
 * @property {number} rowsPerStage rows one stage spans (1 when vertexCount fits in a row)
 */

/**
 * Layout of a vertex-stage texture under a texture size limit: vertex i of stage k sits at
 * (i % width, k * rowsPerStage + floor(i / width)). Throws a named Error when no layout fits.
 * @param {number} vertexCount
 * @param {number} stageCount
 * @param {number} maxSize MAX_TEXTURE_SIZE
 * @returns {VertexTextureLayout}
 */
export function vertexTextureLayout(vertexCount, stageCount, maxSize) {
  const rowsPerStage = Math.ceil(vertexCount / maxSize);
  const width = Math.ceil(vertexCount / rowsPerStage);
  if (rowsPerStage * stageCount > maxSize) {
    throw new Error(`leaf bake: ${vertexCount} vertices x ${stageCount} stages need ${rowsPerStage * stageCount} ` +
      `texture rows, above MAX_TEXTURE_SIZE ${maxSize}; bake a leaf with fewer vertices or stages`);
  }
  return { width, rowsPerStage };
}

/**
 * A stage-major vertex block (`perVertex` values per vertex) padded to `layout`: each stage's run is followed by
 * `width * rowsPerStage - vertexCount` zero texels. Returns `raw` itself when no padding is needed.
 * @template {Uint16Array | Int16Array | Float32Array} T
 * @param {T} raw
 * @param {number} vertexCount
 * @param {number} stageCount
 * @param {number} perVertex
 * @param {VertexTextureLayout} layout
 * @returns {T}
 */
export function padVertexStages(raw, vertexCount, stageCount, perVertex, layout) {
  const texels = layout.width * layout.rowsPerStage;
  if (texels === vertexCount) return raw;
  const out = /** @type {T} */ (new /** @type {any} */ (raw.constructor)(texels * stageCount * perVertex));
  for (let k = 0; k < stageCount; k++) {
    out.set(raw.subarray(k * vertexCount * perVertex, (k + 1) * vertexCount * perVertex), k * texels * perVertex);
  }
  return out;
}

/**
 * The stage texture data, RGBA32F, width stage count, height LEAF_STAGE_ROWS.length.
 * @param {Vat} vat a leaf bake
 * @returns {Float32Array}
 */
export function packLeafStages(vat) {
  const n = vat.stageTimes.length;
  const out = new Float32Array(n * LEAF_STAGE_ROWS.length * 4);
  const raw = (/** @type {string} */ name) => /** @type {VatBlock} */ (vat.blocks.get(name)).raw;
  const collar = raw('collar');
  const direction = raw('direction');
  const arch = raw('arch');
  const sheath = raw('sheath_length');
  const blade = raw('blade_length');
  for (let k = 0; k < n; k++) {
    out.set([collar[3 * k], collar[3 * k + 1], collar[3 * k + 2], arch[k]], 4 * k);
    out.set([direction[3 * k], direction[3 * k + 1], direction[3 * k + 2], sheath[k]], 4 * (n + k));
    out[4 * (2 * n + k)] = blade[k];
  }
  return out;
}

/**
 * @typedef {object} VariantManifest
 * @property {[number, number]} size width, height in pixels
 * @property {number} v_collar
 * @property {string[]} variants texture names, in variant index order
 */

/**
 * Checks variants.json against the bake.
 * @param {any} manifest
 * @param {number} vCollar v_collar of the bake
 * @returns {VariantManifest}
 */
export function checkManifest(manifest, vCollar) {
  const size = manifest?.size;
  if (!Array.isArray(size) || size.length !== 2 || !size.every((n) => Number.isInteger(n) && n > 0)) {
    throw new Error(`variants.json: size must be [width, height] in pixels, got ${JSON.stringify(size)}`);
  }
  const variants = manifest.variants;
  if (!Array.isArray(variants) || !variants.length || !variants.every((v) => typeof v === 'string' && v)) {
    throw new Error(`variants.json: variants must be a non-empty list of names, got ${JSON.stringify(variants)}`);
  }
  if (!(Math.abs(manifest.v_collar - vCollar) < 1e-9)) {
    throw new Error(`variants.json: v_collar is ${JSON.stringify(manifest.v_collar)} but the leaf bake uses ${vCollar}; ` +
      'regenerate the textures (dev/organ/textures.py) or set v_collar to the value of the bake');
  }
  return manifest;
}

/**
 * Throws unless the textures hold the variants the species' leaves pick from, in the same order.
 * @param {readonly string[]} speciesVariants variants of the grass species
 * @param {readonly string[]} textureVariants variants of variants.json
 */
export function checkVariants(speciesVariants, textureVariants) {
  if (JSON.stringify(speciesVariants) === JSON.stringify(textureVariants)) return;
  throw new Error(`species/grass.mjs has the texture variants ${JSON.stringify(speciesVariants)} but ` +
    `assets/organs/grass_leaf/variants.json lists ${JSON.stringify(textureVariants)}; make the two equal`);
}

/**
 * Throws unless an image has the size variants.json states.
 * @param {string} name file name
 * @param {{width: number, height: number}} image
 * @param {readonly number[]} size
 */
export function checkImageSize(name, image, size) {
  if (image.width !== size[0] || image.height !== size[1]) {
    throw new Error(`${name} is ${image.width} x ${image.height} pixels but variants.json states ${size[0]} x ${size[1]}; ` +
      'resize the image or change size in variants.json');
  }
}
