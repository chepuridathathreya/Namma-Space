const test = require("node:test");
const assert = require("node:assert");
const ar = require("../src/viewer/ar.js");

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

function truth(s, a, tx, tz) { return { s, a, tx, tz }; }

test("start alignment puts the map start on the phone and keeps the facing", () => {
  const start = { x: -3.3, z: 0.01 }, fwd = { x: 0.95, z: -0.32 }, phone = { x: 0.4, z: -1.2 }, pf = { x: 0, z: -1 };
  const t = ar.fromStart(start, fwd, phone, pf);
  const p = ar.toPhone(t, start.x, start.z);
  near(p.x, phone.x); near(p.z, phone.z);
  const ahead = ar.toPhone(t, start.x + fwd.x, start.z + fwd.z);
  near(Math.atan2(ahead.z - p.z, ahead.x - p.x), Math.atan2(pf.z, pf.x));
});

test("two-point lock recovers a 25% scale error, rotation and shift", () => {
  const real = truth(1.25, 0.7, 2, -1), A = { x: -3.3, z: 0.0 }, B = { x: 1.3, z: -0.4 };
  const t = ar.fromTwoPoints(A, ar.toPhone(real, A.x, A.z), B, ar.toPhone(real, B.x, B.z));
  near(t.s, 1.25); near(t.a, 0.7); near(t.tx, 2); near(t.tz, -1);
  const m = ar.toMap(t, ...Object.values(ar.toPhone(t, 0.5, 0.9)));
  near(m.x, 0.5); near(m.z, 0.9);
});

test("two-point lock refuses points that are too close", () => {
  assert.strictEqual(ar.fromTwoPoints({ x: 0, z: 0 }, { x: 0, z: 0 }, { x: 0.5, z: 0 }, { x: 0.5, z: 0 }), null);
});

test("arrows are spaced along the route and face the walking direction", () => {
  const marks = ar.along([{ x: 0, z: 0 }, { x: 0, z: 1.2 }, { x: 1, z: 1.2 }], { x: 0, z: 0 }, 0.5, 10);
  assert.strictEqual(marks.length, 4);
  near(marks[0].z, 0.5); near(marks[0].dir, 0);
  near(marks[2].x, 0.3, 1e-9); near(marks[2].dir, Math.PI / 2);
});
