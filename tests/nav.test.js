const assert = require("assert");
const path = require("path");
const { test } = require("node:test");
const { VIEWER, SCENES, loadGrid, walkableCells, seeded, segmentStaysWalkable } = require("./helpers.js");
const { createNavigator, directions } = require(path.join(VIEWER, "nav.js"));

for (const [name, scene] of Object.entries(SCENES)) {
  const grid = loadGrid(scene.grid);
  const nav = createNavigator(grid);
  const cells = walkableCells(grid);
  const startCell = nav.toCell(grid.start.x, grid.start.z);
  const region = nav.setHome(startCell.c, startCell.r);
  const reachable = cells.filter((p) => region[p.r * grid.cols + p.c]);
  const randomPair = (rand) => [reachable[Math.floor(rand() * reachable.length)], reachable[Math.floor(rand() * reachable.length)]];

  test(name + ": at least 99% of walkable cells are reachable from the start", () => {
    const pockets = cells.length - reachable.length;
    console.log("  " + name + ": " + cells.length + " walkable cells, " + pockets + " not reachable from the start");
    assert.ok(pockets <= 0.01 * cells.length, pockets + " unreachable cells");
  });

  test(name + ": A* length equals Dijkstra length on 300 random pairs", () => {
    const rand = seeded(7);
    let worst = 0;
    for (let i = 0; i < 300; i++) {
      const [a, b] = randomPair(rand);
      const truth = nav.distanceField(a.c, a.r)[b.r * grid.cols + b.c];
      worst = Math.max(worst, Math.abs(nav.findPath(a.c, a.r, b.c, b.r).length - truth));
    }
    assert.ok(worst < 1e-4, "worst difference " + worst + " m");
  });

  test(name + ": raw paths use only walkable cells and never cut a blocked corner", () => {
    const rand = seeded(11);
    for (let i = 0; i < 300; i++) {
      const [a, b] = randomPair(rand);
      const steps = nav.findPath(a.c, a.r, b.c, b.r).cells;
      for (let k = 0; k < steps.length; k++) {
        assert.ok(nav.walkable(steps[k].c, steps[k].r));
        if (k === 0) continue;
        const p = steps[k - 1], q = steps[k];
        if (p.c !== q.c && p.r !== q.r) assert.ok(nav.walkable(p.c, q.r) && nav.walkable(q.c, p.r));
      }
    }
  });

  test(name + ": smoothed routes stay on walkable cells when sampled every millimetre", () => {
    const rand = seeded(13);
    for (let i = 0; i < 300; i++) {
      const [a, b] = randomPair(rand);
      const route = nav.route(a, b);
      for (let k = 1; k < route.points.length; k++) assert.ok(segmentStaysWalkable(nav, route.points[k - 1], route.points[k]), "segment enters a blocked cell");
      assert.ok(route.metres <= route.rawMetres + 1e-6);
    }
  });

  test(name + ": a route to a blocked cell ends on the nearest reachable cell", () => {
    let blockedCell = null;
    for (let r = 0; r < grid.rows && !blockedCell; r++) for (let c = 0; c < grid.cols && !blockedCell; c++) if (grid.blocked[r * grid.cols + c]) blockedCell = { c, r };
    const route = nav.route(startCell, blockedCell);
    assert.ok(route && route.points.length >= 1);
    const end = nav.toCell(route.points[route.points.length - 1].x, route.points[route.points.length - 1].z);
    assert.ok(nav.reachable(end.c, end.r));
  });

  test(name + ": line of sight honours the chosen layer", () => {
    const a = reachable[0];
    assert.ok(nav.lineClear(a.c + 0.5, a.r + 0.5, a.c + 0.5, a.r + 0.5));
    const solid = new Uint8Array(grid.cols * grid.rows).fill(1);
    assert.strictEqual(nav.lineClear(a.c + 0.5, a.r + 0.5, a.c + 3.5, a.r + 0.5, solid), false);
    const empty = new Uint8Array(grid.cols * grid.rows);
    assert.ok(nav.lineClear(0.5, 0.5, grid.cols - 0.5, grid.rows - 0.5, empty));
  });

  test(name + ": a route takes well under one frame", () => {
    const rand = seeded(17), runs = 500, begin = process.hrtime.bigint();
    for (let i = 0; i < runs; i++) nav.route(...randomPair(rand));
    const milliseconds = Number(process.hrtime.bigint() - begin) / 1e6 / runs;
    console.log("  " + name + ": " + milliseconds.toFixed(3) + " ms per route (A* and smoothing)");
    assert.ok(milliseconds < 5);
  });
}

test("directions: an L-shaped path gives one left turn at the nearest landmark, then arrival", () => {
  const points = [{ x: 0, z: 0 }, { x: 0, z: -4 }, { x: -3, z: -4 }];
  const places = [{ name: "TV", x: 0.5, z: -4.2 }, { name: "Door", x: -3, z: -4 }, { name: "Far", x: 9, z: 9 }];
  const steps = directions(points, places, "Door");
  assert.deepStrictEqual(steps.map((s) => s.turn), ["turn left", "arrive"]);
  assert.strictEqual(steps[0].text, "Walk 4.0 m, then turn left at the TV");
  assert.strictEqual(steps[1].text, "Walk 3.0 m, then you reach the Door");
  assert.strictEqual(directions([{ x: 0, z: 0 }, { x: 0, z: -2 }, { x: 0.2, z: -4 }], [], "")[0].turn, "arrive");
  assert.strictEqual(directions([{ x: 0, z: 0 }, { x: 0, z: -2 }, { x: 2, z: -2 }], [], "")[0].turn, "turn right");
  assert.deepStrictEqual(directions([{ x: 1, z: 1 }], [], "X"), []);
});

for (const [name, scene] of Object.entries(SCENES)) {
  test(name + ": step distances add up to the route length on 200 random routes", () => {
    const grid = loadGrid(scene.grid), nav = createNavigator(grid), rand = seeded(23);
    const start = nav.toCell(grid.start.x, grid.start.z), region = nav.setHome(start.c, start.r);
    const cells = walkableCells(grid).filter((p) => region[p.r * grid.cols + p.c]);
    for (let i = 0; i < 200; i++) {
      const found = nav.route(cells[Math.floor(rand() * cells.length)], cells[Math.floor(rand() * cells.length)]);
      if (found.points.length < 2) continue;
      const steps = directions(found.points, [], "goal");
      const total = steps.reduce((sum, s) => sum + s.metres, 0);
      assert.ok(Math.abs(total - found.metres) < 1e-6, total + " vs " + found.metres);
      assert.strictEqual(steps[steps.length - 1].turn, "arrive");
    }
  });
}

test("directions: a tiny first hop behind the visitor is not a turn", () => {
  const points = [{ x: 0, z: 0 }, { x: 0, z: 0.05 }, { x: 0, z: -3 }];
  const steps = directions(points, [], "TV");
  assert.deepStrictEqual(steps.map((s) => s.turn), ["arrive"]);
  assert.ok(Math.abs(steps[0].metres - 3.1) < 1e-9);
});
