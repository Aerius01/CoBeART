// Draws the stem pieces and the stalks of the flowers as tubes (stem-shader.mjs), from the plants and records of
// plant-data.mjs. They are blended over what is drawn before, so they come last. `capture` reads what the vertex shader
// makes of the records back by transform feedback.

import { createStaticBuffer, instanceAttributes } from '../gl.mjs';
import { setFlowerStandUniforms } from './flower-renderer.mjs';
import { FLOWER_STAND_UNIFORMS, PART_RECORD_UNIFORMS } from './flower-shader.mjs';
import { createOrganProgram, createVertexArrays } from './organ-program.mjs';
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
 * @param {import('./plant-data.mjs').PlantData} data what it draws
 * @returns {StemRenderer}
 */
export function createStemRenderer(gl, data) {
  const indices = createStaticBuffer(gl, gl.ELEMENT_ARRAY_BUFFER, STEM_INDICES);

  /** The tubes made of one kind of record. */
  const createKind = (/** @type {'stems' | 'flowers'} */ kind, /** @type {number} */ floats, setShape, uniforms) => {
    const program = createOrganProgram(gl, data, {
      label: `stem renderer, ${kind}`,
      vertexShader: ({ capture }) => stemVertexShader({ stalk: kind === 'flowers', capture }),
      fragment: STEM_FRAGMENT_SHADER, uniforms: [...PART_RECORD_UNIFORMS, 'viewport', ...uniforms],
      varyings: STEM_VARYINGS,
      setConstants() {},
      setDraw(u, { shape }) {
        const [, , width, height] = gl.getParameter(gl.VIEWPORT);
        gl.uniform2f(u.viewport, width, height);
        setShape(u, shape);
      },
    });
    const vertexArrays = createVertexArrays(gl, () => gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices),
      (group) => instanceAttributes(gl, group[kind].buffer, STEM_LOCATION, floats));
    const draws = () => data.groups().map((group, g) =>
      ({ count: group[kind].count, bind: () => vertexArrays.bind(group, g) }));
    return {
      draw(/** @type {OrganUniforms} */ d) {
        program.use(d);
        for (const { bind, count } of draws()) {
          if (count === 0) continue;
          bind();
          gl.drawElementsInstanced(gl.TRIANGLES, STEM_INDICES.length, gl.UNSIGNED_SHORT, 0, count);
        }
      },
      capture: (/** @type {OrganUniforms} */ d) =>
        /** @type {StemCapture} */ (program.capture(d, draws(), STEM_VERTICES)),
      dispose() {
        vertexArrays.dispose();
        program.dispose();
      },
    };
  };
  const pieces = createKind('stems', STEM_RECORD_FLOATS,
    (u, { stemFadeRate }) => gl.uniform1f(u.fadeRate, stemFadeRate), []);
  const stalks = createKind('flowers', FLOWER_RECORD_FLOATS,
    (u, shape) => setFlowerStandUniforms(gl, u, shape), FLOWER_STAND_UNIFORMS);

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
      gl.bindVertexArray(null);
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
