const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadGrid, loadPois, segmentStaysWalkable } = require("./helpers.js");
const { createNavigator } = require("../src/viewer/nav.js");
const poi = require("../src/viewer/poi.js");

const assets = path.resolve(__dirname, "../scenes/earlier/researchpark/site/assets");
const available = fs.existsSync(path.join(assets, "manifest.json"));
const scene = available && loadPois(path.join(assets, "manifest.json"));
const tagged = available && loadPois(path.join(assets, scene.pois)).pois;
const suggestions = path.join(assets, "pois_suggested.json");

test("Research Park finds named destinations across scripts and word orders", { skip: !available }, () => {
  const cases = {
    "startup1": ["startup 1", "lab1", "wheelchair", "startup१"],
    "credit wall": ["poster", "wall credit", "पोस्टर", "పోస్టర్"],
    "showarea": ["show area", "showcase", "ads", "showarea"],
    "TV": ["tv", "television", "टीवी", "టీవీ"],
    "thumb": ["fingerprint reader", "biometric device", "thumb", "अंगूठा"],
    "startup hall": ["hall startup", "darwaza", "दरवाज़ा", "తలుపు"],
    "Lift 1": ["lift1", "elevator 1", "लिफ्ट १", "లిఫ్ట్ ౧"],
    "lift 2": ["lift 2", "2 elevator", "लिफ्ट २", "లిఫ్ట్ ౨"],
    "random banner": ["banner", "बैनर", "బ్యానర్", "banner random"]
  };
  for (const [expected, names] of Object.entries(cases)) {
    for (const name of names) {
      for (const query of [name, "where is the " + name, name + " kahan hai"]) {
        assert.equal(poi.search(query, tagged)[0]?.poi.name, expected, query);
      }
    }
  }
});

test("Research Park routes to reviewed and suggested places", { skip: !available }, () => {
  const grid = loadGrid(path.join(assets, scene.grid));
  const nav = createNavigator(grid);
  const home = nav.toCell(grid.start.x, grid.start.z);
  nav.setHome(home.c, home.r);
  const queued = fs.existsSync(suggestions) ? loadPois(suggestions).pois : [];
  for (const item of queued) {
    assert.ok(item.views >= 3 && item.confidence > 0);
    assert.ok(fs.statSync(path.join(assets, item.photo)).size > 0);
    const cell = nav.toCell(item.stand.x, item.stand.z);
    assert.ok(nav.reachable(cell.c, cell.r), item.name);
  }
  const places = poi.placeOnGrid([...tagged, ...queued.filter(q => !tagged.some(t => t.id === q.id))], nav);
  for (const start of places) {
    for (const goal of places) {
      const route = nav.route(start.stand, goal.stand);
      assert.ok(route, start.poi.name + " to " + goal.poi.name);
      for (let i = 1; i < route.points.length; i++) {
        assert.ok(segmentStaysWalkable(nav, route.points[i-1], route.points[i]));
      }
    }
  }
  console.log(places.length, "places,", places.length * (places.length - 1), "directed routes");
});

