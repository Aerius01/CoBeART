// Glade view matrices (public/worlds/glade/render/view.mjs, an ES module).
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../public/worlds/glade/render/view.mjs');

const ARENA = { x: [-2000, 3000], y: [-1000, 2000] };
const Z_MAX = 800;

/** NDC of a point under a column-major matrix without perspective. */
const project = (m, [x, y, z]) => [0, 1, 2].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]);

const near = (got, want) => assert.ok(Math.abs(got - want) < 1e-6, `${got} != ${want}`);

test('top-down: x_max is at the left and y_min at the top', async () => {
  const { topDownMatrix } = await load();
  const [x, y] = project(topDownMatrix(ARENA, 1, Z_MAX), [ARENA.x[1], ARENA.y[0], 0]);
  near(x, -1);
  near(y, 1);
});

test('top-down: depth keeps -zMax to zMax, higher nearer', async () => {
  const { topDownMatrix } = await load();
  const m = topDownMatrix(ARENA, 1, Z_MAX);
  for (const [z, ndc] of [[Z_MAX, -1], [0, 0], [-Z_MAX, 1]]) near(project(m, [0, 0, z])[2], ndc);
});
