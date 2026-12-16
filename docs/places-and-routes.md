# Places, search and routes

Last updated: 2026-12-17 (Round 3).

The viewer shows named places (points of interest), searches them, and draws a walkable route to the one you pick. The route is A* on the same collision grid that stops you at walls, so it never crosses a blocked cell.

## In the viewer

| Action | How |
|---|---|
| Find a place | `/` or `Ctrl+K`, then type. Typos and other names such as "almirah" work. |
| Pick a place | Click its label or its pin on the map, or aim at it and press `E`. |
| Go there | `G` walks the route, `F` flies there, `X` clears it. |
| Hear directions | Press the speaker button at the top. Choose English, हिन्दी or తెలుగు in Settings. It is off until you press it. |
| Change room | Walk to a door and press `E` or tap its sign. The next room swaps in without reloading; the back button returns. |

Search understands names, aliases, Hindi and Telugu, small spelling mistakes, and questions: words such as "take me to", "where is", "how do I get to", "कहाँ है", "कैसे जाएं", "ఎక్కడ ఉంది" and "ఎలా వెళ్ళాలి" are ignored, so "टीवी कहाँ है" finds the TV.

In a venue with several rooms, search also lists the other rooms' places ("in the Auditorium"). The route goes to the door, through it, and continues to the place, and **Walk there** carries on through the door by itself.

Labels show whenever there is a clear line of sight to the place (up to 35 m, names up to 20 m) and hide only while a wall or a tall object is in the way. Seats lower than the line from your eye do not hide them.

## Data

Places live in `site/assets/pois.json`, named by the `"pois"` key in `site/assets/manifest.json`. A scene without that key works as before, with no places.

```json
{ "id": "fridge", "name": "Fridge", "aliases": ["refrigerator"], "category": "appliance",
  "x": -0.22, "y": 0.81, "z": -1.37, "description": "Refrigerator in the kitchen corner" }
```

`x`, `y` and `z` are in metres, and `y` is height. An optional `"stand": {"x": 0, "z": 0}` sets where the visitor stands. Without it, the viewer picks a walkable spot about 1.2 m in front of the place.

A room's `manifest.json` can also hold `"routing": {"clearance": 0.6, "penalty": 3}`. Then cells within 0.6 m of an obstacle cost up to four times as much, so A* keeps to the middle of aisles instead of brushing seat rows, and the route is only straightened where it stays as far from obstacles. The Round 3 auditorium uses it; other scenes route by shortest distance.

## Tagging places (STEP 4)

1. Run `scripts/windows/step4_tag_places.bat`, or `python src/pipeline/step4_tag_places.py --site scenes/<name>/site` on any system. If the automatic finder is installed, suggestions are made first; review each one.
2. The scene opens at `http://localhost:8766/?edit=1`.
3. Aim the centre dot at an object, press `T`, and type a name.
4. Press **Save to project**. The file is checked against the walkable grid, the old file is backed up to `tmp/poi_backups/`, and `pois.json` is written.

You can also edit `pois.json` by hand.

## Code

All in `src/viewer/`:

| File | Role |
|---|---|
| `nav.js` | A* pathfinding on the collision grid, with the optional clearance cost |
| `poi.js` | place search and spatial index |
| `poi_ui.js` | labels, search box, routes across rooms, voice guidance and map pins |
| `guide.js` | 3D route arrows, turn-by-turn steps and the destination marker |
| `poi_editor.js` | the tagging tool |
| `main.js` | the viewer: renderer, movement, collision, live map |

## Tests

`node --test "tests/*.test.js"` runs 56 checks on the real scene grids and place files (Node.js 21 or newer). Python tests: `python tests/test_floor_levels.py` (floor heights on stairs) and `python tests/test_step4_suggest.py` (when STEP 4 makes suggestions).
