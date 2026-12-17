const test = require("node:test");
const assert = require("node:assert");
const ar = require("../src/ar/ar.js");

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} vs ${b}`);

function truth(s, a, tx, tz) { return { s, a, tx, tz }; }

test("a sticker seen from in front locks position and facing", () => {
  const fridge = { x: 0.5, z: -1.35 }, stand = { x: -0.08, z: -1.1 };
  const real = { s: 1, a: 0.9, tx: 2, tz: -1 };
  const seen = ar.toPhone(real, fridge.x, fridge.z), eye = ar.toPhone(real, stand.x, stand.z);
  const t = ar.fromSticker(fridge, stand, seen, eye);
  near(Math.cos(t.a), Math.cos(0.9)); near(Math.sin(t.a), Math.sin(0.9)); near(t.tx, 2); near(t.tz, -1);
  const back = ar.toMap(t, eye.x, eye.z);
  near(back.x, stand.x); near(back.z, stand.z);
});

test("sticker distance comes from its size in the camera image", () => {
  const corners = [{ x: 450, y: 250 }, { x: 550, y: 250 }, { x: 550, y: 350 }, { x: 450, y: 350 }];
  const p = ar.stickerSpot(corners, 1000, 600, 800, 800, 0.07);
  near(p.z, -0.56); near(p.x, 0); near(p.y, 0);
  const right = ar.stickerSpot(corners.map((c) => ({ x: c.x + 200, y: c.y })), 1000, 600, 800, 800, 0.07);
  near(right.x, 0.14); near(right.z, -0.56);
});

test("a camera fix from the laptop locks position, facing and scale", () => {
  const real = { s: 1.2, a: -0.7, tx: 3, tz: 0.5 };
  const pose = (x, z, yaw) => {
    const axes = [[Math.cos(yaw), Math.sin(yaw)], [0.1 * Math.sin(yaw), -0.1 * Math.cos(yaw)], [-Math.sin(yaw), Math.cos(yaw)]];
    const p = ar.toPhone(real, x, z), turn = (v) => [v[0] * Math.cos(real.a) - v[1] * Math.sin(real.a), v[0] * Math.sin(real.a) + v[1] * Math.cos(real.a)];
    return { map: { x, z, axes }, phone: { x: p.x, z: p.z, axes: axes.map(turn) } };
  };
  const fixes = [pose(0, 0, 0.3), pose(0.4, 0.2, 1), pose(2, -1.5, 2)];
  near(ar.scaleFrom(fixes.slice(0, 2)), 1);
  near(ar.scaleFrom(fixes), 1.2);
  const t = ar.fromFix(fixes[2].map, fixes[2].phone, ar.scaleFrom(fixes));
  near(t.a, real.a); near(t.tx, real.tx); near(t.tz, real.tz);
  near(ar.scaleFrom([pose(0, 0, 0), { map: { x: 3, z: 0 }, phone: { x: 40, z: 0 } }]), 1);
});

test("one far-away camera fix is doubted until the next fix agrees with it", () => {
  const here = { x: 0, z: 0 }, near = { x: 0.6, z: -0.4 }, far = { x: 3, z: 2 };
  assert.strictEqual(ar.judge(here, near, null), "agrees");
  assert.strictEqual(ar.judge(here, far, null), "doubt");
  assert.strictEqual(ar.judge(here, far, { x: -4, z: 0 }), "doubt");
  assert.strictEqual(ar.judge(here, far, { x: 3.2, z: 1.7 }), "moved");
});

test("places in the other room are reached through the door between the rooms", () => {
  const door = { x: 0.45, z: -3.98, label: "Go up the steps to the Auditorium", href: "../auditorium/?spawn=entrance" };
  const list = ar.awayPlaces(door, [{ id: "stage", name: "Stage", x: 1, z: 2, stand: { x: 1, z: 1 } }, { id: "loose", name: "Loose" }]);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0], { id: "auditorium:stage", realId: "stage", room: "auditorium", door: door.label, name: "Stage (Auditorium)", x: 0.45, z: -3.98, stand: { x: 0.45, z: -3.98 } });
});

test("opening the other room's page carries the chosen place only into that room", () => {
  const stage = { room: "auditorium", realId: "stage" };
  assert.equal(ar.roomUrl("auditorium", "?vps=https://a.b", stage), "../auditorium/?vps=https%3A%2F%2Fa.b&to=stage");
  assert.equal(ar.roomUrl("lobby", "?vps=https://a.b&to=stage", stage), "../lobby/?vps=https%3A%2F%2Fa.b");
  assert.equal(ar.roomUrl("lobby", "", null), "../lobby/");
});
