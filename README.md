# NammaSpace

A phone video of an indoor space becomes a photoreal 3D digital twin that runs in the browser. You can walk through it with collision, search for places in it, and follow a walkable route to them.

Team Matrix (Chepuri Dathatreya) · IIT Techfest 2026, NammaSpace challenge

**Live app:** https://namma-space.pages.dev/ · **Round 3 venue (IIT Bombay lobby and auditorium):** https://namma-space.pages.dev/venue/ · **Project page, report and research:** https://namma-space-documentation.pages.dev/

![The Round 3 auditorium in the live viewer, with tagged places, the live map and the place search](web/report-site/round3/hall.jpg)

Real video frame (left) and the same camera view rendered from the auditorium splat (right):

![A video frame from the stage toward the seats next to the same view rendered from the splat](web/report-site/round3/compare_stage.jpg)

**Round 3 in numbers:** 2 rooms joined by a door, 45 tagged places (20 lobby, 25 auditorium), 1,164 directed routes between every place, start point and door checked on walkable cells by [`tests/round3.test.js`](tests/round3.test.js). Details: [`scenes/round3-venue/README.md`](scenes/round3-venue/README.md).

## Objective

The challenge asks for a pipeline that converts 2D smartphone captures of an indoor space into an interactive 3D digital twin with:

1. a reconstruction that looks as close to the real space as possible,
2. free roaming with obstacle-aware movement,
3. points of interest (POIs) that can be tagged and searched,
4. navigation from the visitor to a chosen POI.

Constraints set by the organizers: open-source tools only, no commercial reconstruction services, and reconstruction quality is judged first.

## Approach

![Architecture: phone video, then prepare, train, finish and tag places, then the web viewer](docs/img/architecture.svg)

| Step | What it does | Built with | Output |
|---|---|---|---|
| Capture | One slow, steady 4K walk at one height with exposure locked, plus about 80 photos of corners. Rules are in the [capture SOP](docs/capture-sop.md). | Phone camera | `video.mp4` |
| 1. Prepare | Keeps the sharpest frame of every half second, solves camera poses and sparse points, finds the floor, sets metric scale and builds a first collision grid from the camera path. | ffmpeg, OpenCV, COLMAP 3.9 | `bundle.zip` |
| 2. Train | Trains a 3D Gaussian splat for 30,000 steps and scores it on held-out frames. Runs on a free Colab or Kaggle T4 ([cloud training](docs/cloud-training.md)) or on a local NVIDIA GPU of 16 GB or more. Round 3 rooms were trained with gsplat MCMC, depth loss and a bilateral grid, 1.5 M Gaussians per room (`src/training/kaggle/STEP2_stack3_mcmc_kaggle.ipynb`). | nerfstudio 1.1.5 (splatfacto), gsplat 1.4, PyTorch | `splat.ply` |
| 3. Finish | Moves the splat into the floor-aligned metric frame, removes floaters and mirror ghosts below the floor, compresses it best-first, and merges a splat-based collision grid with the camera-path grid. | NumPy, SciPy | `.qsplat`, `collision.json` |
| 4. Tag places | A browser editor: aim at an object, press `T`, name it. Optional automatic suggestions (OWLv2 on the capture frames, placed in 3D from at least three views) wait for a person to accept, rename or reject them. Each place is checked against the walkable grid before it is saved. See [places and routes](docs/places-and-routes.md). | the viewer, Python, OWLv2 (local GPU) | `pois.json` |
| Viewer | Static website. Draws the splat in full colour with Spark, stops the visitor at walls, searches places (typos, Hindi and Telugu words, "nearest" by walking distance) and draws an A* route on the same grid: 3D floor chevrons that flow toward the place, a light beacon on the destination, a heading arrow and turn-by-turn steps ("Walk 9.8 m, then bear left near the TV"). Since Round 3: rooms joined by doors swap in place, routes and search cross between rooms, each device gets a build it can draw (full splat on a graphics card, a cleaned build on built-in graphics and phones), and optional voice guidance speaks English, Hindi or Telugu. Details: [places and routes](docs/places-and-routes.md) and the [multi-room guide](docs/multi-room-guide.md). | Spark 2.4, Three.js 0.180, WebGL2, plain JavaScript, Cloudflare Pages | website |

## Status

| Round | Scope | State |
|---|---|---|
| 1 | Reconstruction and free roaming | Submitted, qualified for Round 2 on 10 Nov 2026 |
| 2 | POI tagging, search and navigation | Built and live in all scenes with places: 15 places in the 4K scene, 6 in the hallway scene |
| 3 | On-site capture of the venue | Done. Captured the IIT Bombay 3rd floor lobby and auditorium on 15 Dec 2026 (4 videos, 45.5 min, 338 photos). Multi-room navigation with height-aware floor grids and a connecting door; moving between the two separately reconstructed rooms is a door transition, not walking the stairs. 45 places, live at https://namma-space.pages.dev/venue/. Pitch on 17 Dec 2026. Earlier rehearsal: research park, Experiment 5. |

## Results

Scores are measured on frames held out from training.

| Scene | Folder | Frames | Gaussians | PSNR | SSIM | LPIPS | Places |
|---|---|---:|---:|---:|---:|---:|---:|
| Round 3 venue: auditorium | [`scenes/round3-venue/auditorium`](scenes/round3-venue/auditorium) | 2,308 images | 1,500,000 | 22.18 dB | 0.789 | 0.362 | 25 |
| Round 3 venue: 3rd floor lobby | [`scenes/round3-venue/lobby`](scenes/round3-venue/lobby) | 676 images | 1,500,000 | 21.32 dB | 0.903 | 0.205 | 20 |
| Hallway and bedroom, 4K | [`scenes/earlier/hallway-bedroom-4k`](scenes/earlier/hallway-bedroom-4k) | 937 | 394,846 | 29.12 dB | 0.912 | 0.144 | 15 |
| Research park (test venue) | [`scenes/earlier/researchpark`](scenes/earlier/researchpark) | 1,211 | 690,856 | 22.34 dB | 0.863 | 0.181 | 9 |
| Room | [`scenes/earlier/room`](scenes/earlier/room) | 613 | 541,337 | 27.14 dB | 0.913 | 0.191 | |
| Hallway and bedroom | [`scenes/earlier/hallway-bedroom`](scenes/earlier/hallway-bedroom) | 868 | 650,654 | 26.46 dB | 0.874 | 0.244 | 6 |
| Early bedroom | [`scenes/earlier/bedroom-early`](scenes/earlier/bedroom-early) | not recorded | 700,000 shown | not scored | | | |

The Round 3 venue is two rooms joined by a door, built and joined as described in the [multi-room guide](docs/multi-room-guide.md); trained with gsplat MCMC (`src/training/kaggle/STEP2_stack3_mcmc_kaggle.ipynb` settings). Gaussians are counts after training, except the early bedroom, which predates scoring. The 4K site shows 344,087 after cleaning. Round 3 counts sent to the browser: lobby 250,222 (244,173 + 6,049 floor patch); auditorium 1,500,000 + 2,428 floor patch on a graphics card, 397,032 + 2,428 on built-in graphics and phones. Every stage is listed in the [venue README](scenes/round3-venue/README.md#gaussian-counts), from the STEP 3 logs in [`docs/round3-logs/`](docs/round3-logs). Settings and timings are in each scene's `notes/TRAINING_REPORT.md`, for example [`scenes/earlier/hallway-bedroom-4k/notes/TRAINING_REPORT.md`](scenes/earlier/hallway-bedroom-4k/notes/TRAINING_REPORT.md), for the Room, Hallway and 4K scenes.

## Run it

View the Round 3 venue locally (the server supports the byte ranges the viewer uses):

```bash
python scripts/serve_venue.py 8790 scenes/round3-venue
```

Then open http://localhost:8790/. An earlier single-room scene:

```bash
cd scenes/earlier/hallway-bedroom-4k/site
python -m http.server 8766
```

Then open http://localhost:8766/. Controls: `W A S D` walk, `Shift` run, `/` search places, `G` walk the route, `F` fly there, `N` live map, `M` collision grid.

Rebuild a scene on one Linux machine with an NVIDIA GPU of 16 GB or more:

```bash
pip install -r requirements.txt -r requirements-train.txt
python run_all.py --check
python run_all.py --test
python run_all.py --video my_walk.mp4
```

`--check` lists what is missing, `--test` runs a bundled 40-frame sample end to end, and `--video` runs a full capture. With no local GPU, run STEP 1 on your computer, train with a notebook in [`src/training/`](src/training) on Colab or Kaggle ([cloud training](docs/cloud-training.md)), and finish with STEP 3. Windows launchers for STEPS 1, 3 and 4 are in [`scripts/windows/`](scripts/windows). Full instructions: [run guide](docs/run-guide.md) and [hardware](docs/hardware.md).

Tested: STEPS 1 and 3 on Windows, STEP 2 on Linux, Colab and Kaggle. `run_all.py --test` has not yet been run on a separate clean GPU machine, and native Windows training was not tried.

Tests (Node.js 21 or newer) cover navigation and places on the real scene grids, including every Round 3 route (`tests/round3.test.js`):

```bash
node --test "tests/*.test.js"
```

## Repository layout

```
run_all.py            whole pipeline on one machine
src/
  pipeline/           STEP 1 prepare, STEP 3 finish, STEP 4 tagging, collision, compression
  training/           STEP 2: GPU training script and the Colab and Kaggle notebooks
  viewer/             web viewer every scene site is built from
scenes/
  round3-venue/       Round 3: lobby/ and auditorium/ sites, venue.json, README with counts and checks
  earlier/<name>/     Rounds 1 and 2 scenes and the research park rehearsal:
    site/             the published website for that scene
    notes/            training report for that scene (Room, Hallway, 4K)
web/
  landing/            landing page at namma-space.pages.dev
  report-site/        project page, technical report, SOP and results for all rounds
experimental/         tried but not used, each with its own README:
  lingbot/            LingBot, a faster replacement for COLMAP: 10x faster poses, 8 dB lower quality
  wildanysplat/       WildAnySplat, instant splats that remove people: failed at house scale
tests/                navigation and place tests, bundled sample scene
docs/                 capture SOP, run guide, cloud training, places and routes, multi-room guide, hardware, Round 3 logs
scripts/              deploy.sh and the Windows launchers
workspace/            local working folders for videos, bundles and runs (not in git)
```

The Round 1 submission cites paths from the old layout. Those paths are kept under the git tag [`round-1-layout`](https://github.com/chepuridathathreya/Namma-Space/tree/round-1-layout).

## Known limits

- Ceilings and areas the camera barely saw are rough or dark.
- Collision is a 2D floor grid with a floor height per cell. It follows ramps and raked seating, but stairs can't be walked: rooms on different levels are joined by doors. It does not model overhangs.
- Scale comes from an assumed 1.4 m phone height, not from a measured reference.
- Places are reviewed by hand. Automatic suggestions only count after a person accepts them.
- Routes are checked for connectivity on the saved maps, not measured against the real venue.
