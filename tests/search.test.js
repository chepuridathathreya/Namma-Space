const test = require("node:test");
const assert = require("node:assert/strict");
const { search } = require("../src/viewer/poi.js");
const { loadPois, SCENES } = require("./helpers.js");

test("multiword, reversed and misspelled hallway queries", () => {
  const places = loadPois(SCENES.hallway4k.pois).pois;
  for (const [query, name] of [
    ["kitchen cabinet", "Kitchen Wall Cabinet"], ["window bedroom", "Bedroom Window"],
    ["bedroom windw", "Bedroom Window"], ["where is the fridge", "Fridge"],
    ["almari", "Wardrobe"], ["अलमारी कहाँ है", "Wardrobe"], ["బీరువా ఎక్కడ ఉంది", "Wardrobe"]
  ]) assert.equal(search(query, places)[0]?.poi.name, name, query);
});

test("room digits, intent and distance use distinct ranking rules", () => {
  const places = ["Room 14", "Room 4", "Chair", "Water dispenser", "Desk 1", "Desk 2", "Entrance"]
    .map((name, x) => ({ name, x, z: 0 }));
  const first = (q, distance, between) => search(q, places, distance, between)[0]?.poi.name;
  assert.equal(first("room ४"), "Room 4");
  assert.equal(first("room 1"), undefined);
  assert.equal(first("where can I sit"), "Chair");
  assert.equal(first("I want to drink water"), "Water dispenser");
  assert.equal(first("nearest desk", p => p.x === 4 ? Infinity : 6), "Desk 2");
  assert.equal(first("desk near entrance", p => p.x, p => 8 - p.x), "Desk 2");
  assert.equal(first("desk near nowhere"), undefined);
  assert.equal(first("where is the"), undefined);
});

