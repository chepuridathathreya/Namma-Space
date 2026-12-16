const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadGrid, loadPois, segmentStaysWalkable } = require("./helpers.js");
const { createNavigator } = require("../src/viewer/nav.js");
const poi = require("../src/viewer/poi.js");

const venue = path.resolve(__dirname, "../scenes/round3-venue");

function room(name) {
  const assets = path.join(venue, name, "assets");
  const manifest = loadPois(path.join(assets, "manifest.json"));
  const grid = loadGrid(path.join(assets, manifest.grid));
  const nav = createNavigator(grid, manifest.routing);
  const tagged = loadPois(path.join(assets, "pois.json")).pois;
  return { manifest, nav, tagged, places: poi.placeOnGrid(tagged, nav) };
}

for (const [name, expected] of [["lobby", 20], ["auditorium", 25]]) {
  test("Round 3 " + name + ": every place is found by its own name", () => {
    const { tagged, places } = room(name);
    assert.equal(tagged.length, expected);
    assert.equal(places.length, expected);
    for (const p of tagged) assert.equal(poi.search(p.name, tagged)[0]?.poi.id, p.id, p.name);
  });

  test("Round 3 " + name + ": every place reaches every other place and the door on walkable cells", () => {
    const { manifest, nav, places } = room(name);
    const spawn = manifest.spawns.start, door = manifest.doors[0];
    const stops = [...places.map(p => ({ label: p.poi.name, at: p.stand })), { label: "start", at: nav.toCell(spawn.x, spawn.z) }, { label: "door", at: nav.toCell(door.x, door.z) }];
    let routes = 0;
    for (const a of stops) for (const b of stops) {
      if (a === b) continue;
      const route = nav.route(a.at, b.at);
      assert.ok(route, a.label + " to " + b.label);
      for (let i = 1; i < route.points.length; i++) assert.ok(segmentStaysWalkable(nav, route.points[i - 1], route.points[i]), a.label + " to " + b.label);
      routes++;
    }
    assert.equal(routes, stops.length * (stops.length - 1));
  });
}
