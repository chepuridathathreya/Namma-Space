const test = require("node:test");
const assert = require("node:assert");
const guide = require("../src/viewer/guide.js");

const L = [{ x: 0, z: 0 }, { x: 0, z: -4 }, { x: -3, z: -4 }];

test("aim looks ahead along the path, not at the first tiny hop", () => {
  const hop = [{ x: 0, z: 0 }, { x: 0.03, z: 0.04 }, { x: 0.03, z: -5 }];
  const a = guide.aim(hop, { x: 0, z: 0 });
  assert.ok(Math.abs(guide.wrap(a.yaw - 0)) < 0.05, "yaw " + a.yaw);
});

test("aim turns toward the corner only once the look-ahead passes it", () => {
  assert.ok(Math.abs(guide.aim(L, { x: 0, z: -1 }).yaw) < 1e-6);
  const near = guide.aim(L, { x: 0, z: -3.5 });
  assert.ok(near.yaw > 0.3 && near.yaw < Math.PI / 2, "yaw " + near.yaw);
});

test("aim snaps a visitor beside the path back onto it", () => {
  const a = guide.aim(L, { x: 0.6, z: -1 });
  assert.ok(Math.abs(a.offPath - 0.6) < 1e-9);
  assert.ok(Math.abs(a.onPath.x) < 1e-9 && Math.abs(a.onPath.z + 1) < 1e-9);
});

test("state switches with hysteresis so the text does not flicker", () => {
  assert.strictEqual(guide.state("ahead", 0.35), "ahead");
  assert.strictEqual(guide.state("ahead", 0.45), "turn");
  assert.strictEqual(guide.state("turn", 0.35), "turn");
  assert.strictEqual(guide.state("turn", 2.5), "back");
  assert.strictEqual(guide.state("back", 2.3), "back");
  assert.strictEqual(guide.state("back", 2.0), "turn");
});

test("stepText splits a step into a headline and the next turn", () => {
  const t = guide.stepText([{ text: "Walk 9.8 m, then bear left near the TV" }], 9.8);
  assert.deepStrictEqual(t, { main: "Walk 9.8 m", sub: "then bear left near the TV", full: "Walk 9.8 m, then bear left near the TV" });
  assert.strictEqual(guide.stepText([], 2).main, "2.0 m");
});

test("trail spaces chevrons evenly from near to far and turns them at corners", () => {
  const marks = guide.trail(L, { x: 0, z: 0, seg: 1 }, 0.55, 0, 0.7, 7);
  assert.strictEqual(marks[0].along, 0.7);
  for (let i = 1; i < marks.length; i++) assert.ok(Math.abs(marks[i].along - marks[i - 1].along - 0.55) < 1e-9);
  assert.ok(marks.every((m) => m.along <= 7));
  assert.ok(marks.filter((m) => m.along < 4).every((m) => Math.abs(m.yaw) < 1e-9));
  assert.ok(marks.filter((m) => m.along > 4).every((m) => Math.abs(m.yaw - Math.PI / 2) < 1e-9));
});

test("trail flows forward with the offset and stops at the end of the path", () => {
  const a = guide.trail(L, { x: 0, z: 0, seg: 1 }, 0.55, 0.2, 0.7, 50);
  assert.ok(Math.abs(a[0].along - 0.9) < 1e-9);
  assert.ok(a[a.length - 1].along <= 7 + 1e-9);
  assert.deepStrictEqual(guide.trail(L, { x: 0, z: 0, seg: 1 }, 0.55, 1.1, 0.7, 7)[0].along, guide.trail(L, { x: 0, z: 0, seg: 1 }, 0.55, 0, 0.7, 7)[0].along);
});
