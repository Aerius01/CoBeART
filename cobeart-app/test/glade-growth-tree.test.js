// The network of a plant in the new growth engine: its geometry, what may be added and what a removal takes with it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const {
  loadGrowth, near, handTree, straightStem, randomStep, randomTree, chanceFrom,
} = require('./helpers/glade-growth-plants');

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** A stem with a leaning branch that carries another, on top of the tuft. */
const AXIS = [
  {}, { azimuth: 1, splay: 0.2, branch: [{ azimuth: 2, splay: 1.2, leaf: true }, { azimuth: 2.3, splay: 0.9 },
    { azimuth: -1, splay: 0.6, branch: [{ azimuth: 4, splay: 1.1, flower: true }] }] },
  { azimuth: -2, splay: 0.4 }, {}, { splay: 0.1 }, {}, { azimuth: 3, splay: 0.3 },
  { azimuth: 3.5, splay: 0.25, leaf: true },
];

test('a crown stands alone, upright at the origin', async () => {
  const { createTree, STOCK } = await loadGrowth();
  const { species, pieces } = createTree(STOCK, 5, 2);
  const [crown] = pieces;
  assert.equal(species, STOCK);
  assert.equal(pieces.length, 1);
  assert.deepEqual({ ...crown, azimuth: 0, turn: 0 }, {
    parent: null, kids: [], end: [0, 0, 0], azimuth: 0, splay: 0.02, length_m: 0, place: 0, order: 0, turn: 0,
    jitter: 0, birth: 2, health: 1, leaf: null, flower: null, paid: { leaf: 0, flower: 0, stem: 0, branch: 0 },
  });
  for (const angle of [crown.azimuth, crown.turn]) assert.ok(angle >= 0 && angle < 2 * Math.PI);
  assert.notEqual(crown.azimuth, crown.turn);
});

test('ends equal a slow walk down to the ground, and places and orders follow the axes', async () => {
  const growth = await loadGrowth();
  for (const species of growth.SPECIES) {
    const { pieces } = handTree(growth, species, AXIS);
    assert.equal(pieces.length, 1 + AXIS.length + 4);
    for (const piece of pieces.slice(1)) {
      const sum = [0, 0, 0];
      for (let at = piece; at.parent !== null; at = at.parent) {
        let order = 0, place = 0;
        for (let down = at; down.parent !== null; down = down.parent) {
          if (down.order > down.parent.order) order++;
          if (order === 0) place++;
        }
        if (at.order === 0) assert.equal(at.place, place);
        const { tuft_pieces: tuft, tuft_length_m: short, length_m: long } = species.stem;
        const length = at.order === 0 && at.place <= tuft ? short : long;
        assert.equal(at.length_m, length);
        sum[0] += length * Math.sin(at.splay) * Math.cos(at.azimuth);
        sum[1] += length * Math.sin(at.splay) * Math.sin(at.azimuth);
        sum[2] += length * Math.cos(at.splay);
      }
      sum.forEach((value, i) => near(piece.end[i], value, `${species.name} end ${i}`, 1e-12));
    }
    assert.deepEqual([...new Set(pieces.map(({ order }) => order))], [0, 1, 2]);
    assert.deepEqual(pieces.filter(({ order }) => order === 1).map(({ place }) => place), [1, 2, 3]);
  }
});

test('no piece ends below the ground', async () => {
  const { createTree, pieceFrom, STOCK } = await loadGrowth();
  const [crown] = createTree(STOCK, 1, 0).pieces;
  const down = pieceFrom(STOCK, crown, { azimuth: 0, splay: 3, turn: 0, jitter: 0 }, 'stem', 0);
  assert.equal(down.end[2], 0);
  assert.throws(() => pieceFrom(STOCK, crown, down, 'leaf', 0), /action is "leaf"; give stem or branch/);
});

test('a stem goes on nearly upright, a branch leaves where the leaf is', async () => {
  const growth = await loadGrowth();
  const { createTree, drawDirection, changeSpecies, STOCK } = growth;
  const tree = createTree(STOCK, 3, 0);
  const piece = { ...tree.pieces[0], azimuth: 1, splay: 1, turn: 2, place: 3, jitter: 0.25 };
  const seen = { stem: [], branch: [] };
  for (let i = 0; i < 2000; i++) {
    seen.stem.push(drawDirection(tree, piece, 'stem'));
    seen.branch.push(drawDirection(tree, piece, 'branch'));
  }
  const spans = (action, value, least, most) => {
    const values = seen[action].map(value);
    const slack = 0.02 * (most - least);
    near(Math.min(...values), least, `${action} least`, slack);
    near(Math.max(...values), most, `${action} most`, slack);
    const isInside = values.every((each) => each >= least - 1e-12 && each <= most + 1e-12);
    assert.ok(isInside, `${action} out of [${least}, ${most}]`);
  };
  // The species' values; the other numbers are constants of tree.mjs.
  const { stem: { righting, bend_rad: bend }, rules: { branch } } = STOCK;
  const upright = piece.splay * righting;
  spans('stem', (d) => d.splay, Math.min(1.35, Math.max(0, upright - bend)), Math.min(1.35, upright + bend));
  spans('stem', (d) => d.azimuth, 1 - 4 * bend, 1 + 4 * bend);
  spans('stem', (d) => d.jitter, -0.3, 0.3);
  assert.ok(seen.stem.every(({ turn }) => turn === 2));
  const bud = 2 + 3 * GOLDEN + 0.25;
  spans('branch', (d) => d.azimuth, bud - 0.6, bud + 0.6);
  spans('branch', (d) => d.splay, ...branch.splay_rad);
  spans('branch', (d) => d.turn, 0, 2 * Math.PI);
  spans('branch', (d) => d.jitter, -0.3, 0.3);
  const loose = createTree(changeSpecies(STOCK, { stem: { righting: 1, bend_rad: 1.5 } }), 3, 0);
  const splays = Array.from({ length: 500 }, () => drawDirection(loose, { ...piece, splay: 1.3 }, 'stem').splay);
  assert.equal(Math.max(...splays), 1.35);
  assert.ok(Math.min(...splays) >= 0);
  assert.throws(() => drawDirection(tree, piece, 'ring'), /action is "ring"/);
});

test('what is planned is what gets built', async () => {
  const growth = await loadGrowth();
  const { createTree, drawDirection, pieceFrom, leafShape, flowerShape, SPECIES } = growth;
  const { addPiece, addLeaf, addFlower } = growth;
  const state = (piece) => {
    const { parent, kids, leaf, flower, ...rest } = piece;
    return rest;
  };
  for (const species of SPECIES) {
    const tree = createTree(species, 11, 0);
    const [crown] = tree.pieces;
    // An imagined stem with a branch from it: nothing of it is in the tree.
    const plan = [];
    let parent = crown;
    for (const action of ['stem', 'stem', 'branch', 'stem']) {
      const direction = drawDirection(tree, parent, action);
      parent = pieceFrom(species, parent, direction, action, 4);
      const shapes = { leaf: leafShape(species, parent), flower: flowerShape(species, parent) };
      plan.push({ direction, action, piece: parent, ...shapes });
    }
    assert.equal(tree.pieces.length, 1);
    assert.equal(crown.kids.length, 0);
    assert.ok(plan.every(({ piece }) => piece.kids.length === 0));
    let from = crown;
    plan.forEach(({ direction, action, piece, leaf, flower }, i) => {
      from = addPiece(tree, pieceFrom(species, from, direction, action, 4));
      assert.deepEqual(state(from), state(piece));
      const isFlower = i === 3;
      const organ = (isFlower ? addFlower : addLeaf)(tree, from, 9);
      const shape = isFlower ? flower : leaf;
      const kind = isFlower ? 'flower' : 'leaf';
      assert.deepEqual(organ, { kind, piece: from, birth: 9, health: 1, slot: -1, ...shape });
    });
  }
});

test('a leaf and a flower shade as the drawn ones of their species', async () => {
  const growth = await loadGrowth();
  const blade = await import('../public/worlds/glade/engine/blade.mjs');
  const { bladePoints, flowerPoints, BLADE_POINTS, MATURE_AGE } = blade;
  const { leafShape, flowerShape, GRASS, STOCK } = growth;
  for (const species of [GRASS, STOCK]) {
    const piece = handTree(growth, species, [{ jitter: 0.2, turn: 1 }]).pieces[1];
    const shape = leafShape(species, piece);
    near(shape.azimuth, 1 + GOLDEN + 0.2, 'azimuth', 1e-12);
    assert.equal(shape.angle_offset, species.leaf.angle_rad);
    assert.equal(shape.sheath_m, 0);
    const area = (leaf, factor) => {
      const out = new Float64Array(4 * BLADE_POINTS);
      bladePoints({ base: piece.end, azimuth: 0, splay: 0 }, leaf, MATURE_AGE, 0, factor, out);
      return out.reduce((sum, value, i) => (i % 4 === 3 ? sum + value : sum), 0);
    };
    const size = area(shape, species.leaf.area_factor) / area({ ...shape, scale: 1 }, 1);
    near(size, species.leaf.size, `${species.name} size`, 1e-12);
    const flower = flowerShape(species, piece);
    assert.deepEqual(flower, {
      size: 1, azimuth: shape.azimuth, splay: species.flower.stalk_splay_rad, turn: shape.azimuth,
      stalk_m: species.flower.stalk_m,
    });
    const out = new Float64Array(4 * BLADE_POINTS);
    flowerPoints(piece.end, flower, species.flower, species.flower.opening_age, out);
    const disc = out.reduce((sum, value, i) => (i % 4 === 3 ? sum + value : sum), 0);
    near(disc, Math.PI * species.flower.radius_m ** 2, `${species.name} open disc`, 1e-12);
  }
});

test('a piece carries one organ, an axis goes on from its tip, and the crown stays', async () => {
  const growth = await loadGrowth();
  const { addPiece, addLeaf, addFlower, removeOrgan, removeBranch, pieceFrom, STOCK } = growth;
  const tree = straightStem(growth, STOCK, 3, { leaves: [1], flowers: [2] });
  const [crown, first, second, third] = tree.pieces;
  for (const piece of [first, second]) {
    assert.throws(() => addLeaf(tree, piece, 1), /carries a (leaf|flower)/);
    assert.throws(() => addFlower(tree, piece, 1), /carries a (leaf|flower)/);
  }
  const straight = { azimuth: 0, splay: 0, turn: 0, jitter: 0 };
  assert.throws(() => addPiece(tree, pieceFrom(STOCK, second, straight, 'stem', 1)), /grow from its tip/);
  assert.throws(() => addPiece(tree, third), /in the tree already/);
  const imagined = pieceFrom(STOCK, third, straight, 'stem', 1);
  assert.throws(() => addPiece(tree, pieceFrom(STOCK, imagined, straight, 'stem', 1)), /parent is not/);
  assert.throws(() => removeBranch(tree, crown), /is the crown/);
  assert.throws(() => removeBranch(tree, imagined), /not in the tree/);
  assert.throws(() => removeOrgan(third, 'leaf'), /has no leaf/);
  const leaf = first.leaf;
  assert.equal(removeOrgan(first, 'leaf'), leaf);
  assert.equal(first.leaf, null);
  // An emptied place may grow again.
  assert.equal(addFlower(tree, first, 2), first.flower);
});

test('a removed branch is returned whole, parents first, with its organs', async () => {
  const growth = await loadGrowth();
  const { removeBranch, organsOf, piecesAbove, branchesOf, isTip, STOCK } = growth;
  const tree = handTree(growth, STOCK, AXIS);
  const before = [...tree.pieces];
  const fork = before.find((piece) => piece.order === 0 && piece.place === 2);
  const [top] = branchesOf(fork);
  const carried = before.filter((piece) => piece.order > 0);
  assert.equal(carried.length, 4);
  assert.equal(isTip(fork), false);
  assert.deepEqual(piecesAbove(fork).map(({ place }) => place), [3, 4, 5, 6, 7, 8]);
  assert.deepEqual(piecesAbove(top).map(({ place }) => place), [2, 3]);
  assert.equal(organsOf(tree).length, 3);
  const gone = removeBranch(tree, top);
  assert.deepEqual(gone, carried);
  assert.deepEqual(gone.filter((piece) => piece.leaf || piece.flower).length, 2);
  assert.deepEqual(tree.pieces, before.filter((piece) => !carried.includes(piece)));
  assert.deepEqual(branchesOf(fork), []);
  assert.equal(organsOf(tree).length, 1);
});

test('a branch may leave only where the prototype allowed one, in the stock once 4 pieces stand above', async () => {
  const growth = await loadGrowth();
  const { mayBranch, SPECIES } = growth;
  const expected = {
    grass: { from: 1, to: 3, above: 2, order: 2 },
    stock: { from: 2, to: 6, above: 4, order: 1 },
  };
  for (const species of SPECIES) {
    const { from, to, above, order: most } = expected[species.name];
    for (let order = 0; order <= 3; order++) {
      for (let place = 0; place <= 20; place++) {
        for (let higher = 0; higher <= 5; higher++) {
          // A piece with `higher` pieces above it on its axis.
          let piece = { order, place: place + higher, kids: [] };
          for (let i = higher - 1; i >= 0; i--) piece = { order, place: place + i, kids: [piece] };
          assert.equal(mayBranch(species, piece), place >= from && place <= to && higher >= above && order < most,
            `${species.name} order ${order}, place ${place}, ${higher} above`);
          piece.kids.push({ order: order + 1, place: 1, kids: [] });
          assert.equal(mayBranch(species, piece), false, 'one branch per piece');
        }
      }
    }
  }
});

/** Every field of every piece and organ; the objects they point to as they are. */
const snapshot = (pieces) => new Map(pieces.map((piece) => [piece, {
  ...piece, kids: [...piece.kids], end: [...piece.end], paid: { ...piece.paid },
  leafState: piece.leaf && { ...piece.leaf }, flowerState: piece.flower && { ...piece.flower },
}]));

function checkShape({ pieces }) {
  const index = new Map(pieces.map((piece, i) => [piece, i]));
  assert.equal(index.size, pieces.length, 'every piece once');
  assert.equal(pieces[0].parent, null);
  for (const [i, piece] of pieces.entries()) {
    if (i > 0) {
      assert.ok(index.get(piece.parent) < i, 'parent first');
      assert.equal(piece.parent.kids.filter((kid) => kid === piece).length, 1);
    }
    assert.ok(piece.kids.every((kid) => kid.parent === piece && index.has(kid)), 'kids are in the list');
    assert.ok(piece.kids.filter((kid) => kid.order === piece.order).length <= 1, 'one way up an axis');
    assert.ok(piece.leaf === null || piece.flower === null);
    for (const organ of [piece.leaf, piece.flower]) if (organ !== null) assert.equal(organ.piece, piece);
  }
}

test('the network holds through 1,000 random builds and removals, and touches nothing else', async () => {
  const growth = await loadGrowth();
  for (const [n, species] of growth.SPECIES.entries()) {
    const tree = growth.createTree(species, 20 + n, 0);
    const chance = chanceFrom(growth, 40 + n);
    const counts = {};
    let branches = 0;
    for (let i = 0; i < 1000; i++) {
      const before = snapshot(tree.pieces);
      const order = [...tree.pieces];
      const { action, piece, result } = randomStep(growth, tree, chance, i);
      counts[action] = (counts[action] ?? 0) + 1;
      checkShape(tree);
      const expected = new Map(before);
      let list = order;
      if (action === 'removeBranch') {
        const isAbove = (each) => each !== null && (each === piece || isAbove(each.parent));
        const gone = order.filter(isAbove);
        assert.ok(isDeepStrictEqual(result, gone), 'the branch that was removed');
        gone.forEach((each) => expected.delete(each));
        list = order.filter((each) => !gone.includes(each));
        const parent = before.get(piece.parent);
        expected.set(piece.parent, { ...parent, kids: parent.kids.filter((kid) => kid !== piece) });
      } else if (action === 'stem' || action === 'branch') {
        list = [...order, result];
        expected.set(piece, { ...before.get(piece), kids: [...before.get(piece).kids, result] });
        expected.set(result, snapshot([result]).get(result));
      } else {
        const kind = action.endsWith('Leaf') || action === 'leaf' ? 'leaf' : 'flower';
        const organ = action.startsWith('remove') ? null : result;
        expected.set(piece, { ...before.get(piece), [kind]: organ, [`${kind}State`]: organ && { ...organ } });
      }
      assert.equal(tree.pieces.length, list.length, `${action}: list`);
      assert.ok(tree.pieces.every((each, k) => each === list[k]), `${action}: list`);
      const after = snapshot(tree.pieces);
      for (const each of list) {
        const was = expected.get(each), is = after.get(each);
        for (const key of Object.keys(is)) {
          if (key === 'kids') {
            assert.equal(is.kids.length, was.kids.length, `${action}: kids`);
            assert.ok(is.kids.every((kid, k) => kid === was.kids[k]), `${action}: kids`);
          } else if (['parent', 'leaf', 'flower'].includes(key)) assert.equal(is[key], was[key], `${action}: ${key}`);
          else assert.ok(isDeepStrictEqual(is[key], was[key]), `${action}: ${key}`);
        }
      }
      branches = Math.max(branches, tree.pieces.filter((each) => each.order > 0).length);
    }
    for (const action of ['stem', 'branch', 'leaf', 'flower', 'removeLeaf', 'removeFlower', 'removeBranch']) {
      assert.ok(counts[action] >= 5, `${species.name}: ${counts[action]} times ${action}`);
    }
    assert.ok(branches >= 3, `${species.name}: at most ${branches} pieces on branches`);
  }
});

test('the same seed gives the same tree', async () => {
  const growth = await loadGrowth();
  for (const species of growth.SPECIES) {
    const tree = randomTree(growth, species, 7, { steps: 200 });
    assert.ok(tree.pieces.length > 10);
    assert.ok(isDeepStrictEqual(randomTree(growth, species, 7, { steps: 200 }), tree), 'another tree');
    assert.notDeepEqual(randomTree(growth, species, 8, { steps: 200 }).pieces, tree.pieces);
  }
});
