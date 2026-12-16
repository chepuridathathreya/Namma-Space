# Multi-room venues: a guided walk-through

Use this when one capture covers more than one room, or rooms on different levels joined by stairs or steps. It is how the Round 3 venue (3rd floor lobby + auditorium) was built. No AI assistant is needed: every step is a command, and every check says what to look at and what to do when it fails.
Some steps are not scripted yet. They are marked **by hand**, with the exact files to edit.


## Why rooms are built separately

- The walkable map is **2.5D**: a 10 cm grid where each cell stores walkable/blocked and one floor height. It handles ramps, a few steps and raked seating inside one room. It cannot hold two floors stacked above each other.
- A camera model of two rooms can pass COLMAP's statistics and still be wrong. On 16 Dec one combined model squashed the auditorium into about 1.5 m; another put the auditorium partly inside the lobby, and training on it failed (PSNR 14.4, a grey smear). Each room built on its own worked (PSNR 21–22).
- So: one site per room, joined by **doors** (walk up to it, press E or tap, arrive at a named spot in the other room).

## 1. Capture

1. **One video per room.** Do not join the videos into one file; each video is the natural boundary between rooms.
2. **One short link video** walking through the door, steps or stairs from one room into the next, in both directions if you can. It places the doors.
3. Photos of corners and signs, taken in one room at a time.
4. The rest is in [capture-sop.md](capture-sop.md).

## 2. STEP 1 per room

Run STEP 1 once per room video, with that room's photos:

```
python src/pipeline/step1_prepare.py --video workspace/video/<room>.mp4 --name <room> --photos <that room's photo folder> --camera-height 1.4
```

Add `--global-mapper` on a fast PC: it is much faster than the default incremental mapper (minutes instead of hours on 2,000+ images).

### Layout check (by hand, 2 minutes per room)

Open `workspace/runs/<room>/world/<room>_collision_preview.png` (green = walkable, red = obstacle, yellow = your walk).

| Look at | PASS | FAIL and what to do |
|---|---|---|
| Size of the green area | matches the real room (pace it out or use the floor plan) | much smaller: the model is squashed. Rerun STEP 1 for this room with the other mapper (`--global-mapper` or without it) |
| Your walk (yellow) | one connected line that follows where you walked | broken into pieces far apart: part of the video failed to join. Split the video at the gap and treat the parts as two rooms |
| Seat rows, furniture | red where they really are | a second copy of the room overlapping: two rooms were mixed. Check each video was its own run |
| STEP 1 summary | most frames placed, reprojection error under about 1.5 px | many frames missing: film again more slowly |

Statistics alone are not enough. Both broken models on 16 Dec placed over 98% of images with under 1 px error.

### Raked floors and stairs inside a room

If the floor tilts (auditorium seating, a long ramp), the floor-plane fit can flatten it. Check the walkable map heights: the stage should be flat and the rows should rise. If they are flat, rebuild the world frame taking "up" from the phone instead of the floor (**by hand** today: the Round 3 auditorium used a world frame built this way, kept as `world_phone_up`). Planned: STEP 1 switches to the phone's up on its own when the floor tilts more than about 4 degrees.

### If the rooms came from one combined model

If you already have one model of several rooms (for example from a remote GPU PC), cut it into rooms first by which video each image came from, then load each room as a run:

```
python scripts/setup_room_run.py <room_bundle>.zip world
```

Cutting a combined model is **by hand** today (`src/pipeline/subset_colmap.py` keeps a chosen list of images).

## 3. STEP 2 per room

Train each room's zip on its own (`src/training/kaggle/STEP2_stack3_mcmc_kaggle.ipynb`, or your GPU PC with `src/training/remote/`). Check the held-out scores in the result: PSNR around 20 dB or more for a large venue. Under about 16 dB means the camera model is wrong; go back to the layout check.

## 4. STEP 3 per room, and the phone version

```
python src/pipeline/step3_finish.py
```

This writes `workspace/runs/<room>/site_build/site/`. For phones and PCs with built-in graphics, also export the cleaned splat at SH 1 (**by hand** today):

```
python src/pipeline/export_spark.py --ply workspace/runs/<room>/site_build/<room>_world.ply --assets <a copy of the site's assets folder> --sh 1
```

Name the result `<room>_mobile_sh1.spz` and add it to the room's `manifest.json` as `spark.mobile` (`files`, `matrix`, `count`, `sh`). The viewer picks it for phones and built-in graphics on its own.

## 5. Doors between rooms

1. In the link video, find the frames where the camera passes through the door. Their camera positions (in each room's `world` frame) give the door position in both rooms.
2. Write the venue file `scenes/<venue>/venue.json`: for each room its `source` (the STEP 3 assets folder), `assets` to copy, and `extra` with `spawns` (named start spots), `doors` (position, radius, label, link to the other room with `?spawn=<name>`) and an `arrival` title. See `scenes/round3-venue/venue.json`.
3. Build and serve the venue:

```
python scripts/make_venue.py scenes/<venue>
python scripts/serve_venue.py 8790 scenes/<venue>
```

Then open http://localhost:8790/. Walk to each door and check you arrive facing into the room, on walkable floor.

Finding the door frames is **by hand** today. Planned: a script that reads the link video's frames and writes the doors and spawns.

## 6. STEP 4 and STEP 5 per room

- **Places:** run STEP 4 once per room with `--site scenes/<venue>/<room>`. It makes automatic suggestions first when the finder is installed, then you confirm, rename or delete each one.
- **AR:** build one AR map per room with `scripts/windows/step5_ar_server.bat --run workspace/runs/<room>`. The server serves one room at a time; restart it with the other room's run when you move rooms. The phone link stays the same for each room on every start.

## 7. Problems we hit, and the fix

| Problem | How it showed | Fix |
|---|---|---|
| Model squashed | good statistics, tiny room in the top-down picture | build each room on its own; always look at the picture |
| Rooms overlapping | training PSNR 14 and a grey smear everywhere | one run per room, never one scene of several rooms |
| Videos joined into one file | the room boundary was lost and had to be found again | keep one video per room |
| Different photo sets on two PCs | the same file names were different pictures | copy one photo folder everywhere; check counts before matching |
| Raked seating flattened | rows at one height | take "up" from the phone |
| Steps not walkable | blocked cells at the stairs | a door replaces the climb |
| Low fps on a laptop | Chrome on the built-in GPU | Windows Graphics settings: Chrome to High performance; the site shows this tip |
| Two heavy GPU jobs at once | CUDA errors, out of memory | run them one after the other on a 6 GB GPU and 14 GB RAM |
