// Draws the stem pieces and the stalks of the flowers as tubes (stem-shader.mjs), from the plants and records of
// plant-data.mjs. They are blended over what is drawn before, so they come last. `capture` reads what the vertex shader
// makes of the records back by transform feedback.

import { createStaticBuffer, instanceAttributes } from '../gl.mjs';
import { createOrganProgram, createVertexArrays, drawGroups, groupDraws } from './organ-program.mjs';
import { FLOWER_STAND_UNIFORMS, PART_RECORD_UNIFORMS, setFlowerStandUniforms } from './part-glsl.mjs';
import { FLOWER_RECORD_FLOATS, STEM_RECORD_FLOATS } from './part-layout.mjs';
import {
  STEM_FRAGMENT_SHADER, STEM_INDICES, STEM_LOCATION, STEM_VARYINGS, STEM_VERTICES, stemVertexShader,
} from './stem-shader.mjs';

/** @typedef {import('./organ-program.mjs').OrganUniforms} OrganUniforms */

/**
 * Values per vertex, tube-major, first the four of the foot and then the four of the end; in plant coordinates and m
 * where not said otherwise. `placed` is the point of the tube's axis there, after wind and placement, in arena mm. The
 * others are those of part-layout.mjs readStem, `opacity` being 1 - fade, or 0 before the birth.
 * @typedef {Record<'base' | 'direction' | 'length' | 'thickness' | 'health' | 'opacity' | 'placed', Float32Array>
 *   } StemCapture
 */

/**
 * @typedef {object} StemRenderer
 * @property {number} vertexCount per tube
 * @property {(uniforms: OrganUniforms) => void} draw an instanced draw per group for the pieces and one for the stalks;
 *   leaves blending and culling off
 * @property {(uniforms: OrganUniforms) => {stems: StemCapture, stalks: StemCapture}} capture
 * @property {() => void} dispose
 */

/**
 * @param {WebGL2RenderingContext} gl
 * @param {import('./plant-data.mjs').PlantData} data the plants
 * @param {import('./plant-data.mjs').RecordData} recordData what it draws of them
 * @returns {StemRenderer}
 */
export function createStemRenderer(gl, data, recordData) {
  const indices = createStaticBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, STEM_INDICES);

  /**
   * The tubes made of one kind of record.
   * @param {'stems' | 'flowers'} kind
   * @param {number} floats of a record
   * @param {'stemFadeRate' | 'flowerFadeRate'} fadeRate
   * @param {(u: import('./organ-program.mjs').Locations, shape: import('./part-layout.mjs').PartShape) => void
   *   } setShape sets `uniforms`
   * @param {readonly string[]} uniforms those of its shader alone
   */
  const createKind = (kind, floats, fadeRate, setShape, uniforms) => {
    const program = createOrganProgram(gl, data, {
      label: `stem renderer, ${kind}`,
      vertexShader: ({ capture }) => stemVertexShader({ stalk: kind === 'flowers', capture }),
      fragment: STEM_FRAGMENT_SHADER,
      uniforms: [...PART_RECORD_UNIFORMS, 'viewport', 'lowColour', 'highColour', 'darkens', ...uniforms],
      varyings: STEM_VARYINGS,
      setConstants() {},
      setDraw(u, { shape }) {
        const [, , width, height] = gl.getParameter(gl.VIEWPORT);
        gl.uniform2f(u.viewport, width, height);
        gl.uniform1f(u.fadeRate, shape[fadeRate]);
        const { low, high, darkens_m: darkens } = shape.stemColours;
        gl.uniform3fv(u.lowColour, low);
        gl.uniform3fv(u.highColour, high);
        gl.uniform2fv(u.darkens, darkens);
        setShape(u, shape);
      },
    });
    const vertexArrays = createVertexArrays(gl, () => gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices),
      (group) => instanceAttributes(gl, group[kind].buffer, STEM_LOCATION, floats));
    const draws = () => groupDraws(recordData, kind, vertexArrays);
    return {
      draw(/** @type {OrganUniforms} */ d) {
        program.use(d);
        drawGroups(gl, draws(), STEM_INDICES.length, gl.UNSIGNED_SHORT);
      },
      capture: (/** @type {OrganUniforms} */ d) =>
        /** @type {StemCapture} */ (program.capture(d, draws(), STEM_VERTICES)),
      dispose() {
        vertexArrays.dispose();
        program.dispose();
      },
    };
  };
  const pieces = createKind('stems', STEM_RECORD_FLOATS, 'stemFadeRate', () => {}, []);
  const stalks = createKind('flowers', FLOWER_RECORD_FLOATS, 'flowerFadeRate',
    (u, shape) => {
      setFlowerStandUniforms(gl, u, shape);
      gl.uniform1f(u.ripens, shape.stemColours.stalksRipen ? 1 : 0);
      gl.uniform1f(u.colourAge, shape.colourAge);
    }, [...FLOWER_STAND_UNIFORMS, 'ripens', 'colourAge']);

  return {
    vertexCount: STEM_VERTICES,

    draw(d) {
      gl.enable(gl.DEPTH_TEST);
      // The far sides would be blended in too.
      gl.enable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      pieces.draw(d);
      stalks.draw(d);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
    },

    capture: (d) => ({ stems: pieces.capture(d), stalks: stalks.capture(d) }),

    dispose() {
      gl.deleteBuffer(indices);
      pieces.dispose();
      stalks.dispose();
    },
  };
}
