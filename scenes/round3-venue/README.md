# Round 3 venue: 3rd floor lobby and auditorium

Captured on site at IIT Bombay on 15 Dec 2026. One website, two rooms joined by a door, 45 tagged places. Live at https://namma-space.pages.dev/venue/.

## Run it locally

```
python scripts/serve_venue.py 8790 scenes/round3-venue
```

Then open http://localhost:8790/ in Chrome or Edge. It goes straight to the lobby. `W A S D` walk, `/` search places, `G` walk the route, `E` go through a door.

## Rooms

| Room | Folder | Places | Starts at | Door |
|---|---|---:|---|---|
| Lobby, 3rd floor | `lobby/` | 20 | the lift area (x -2.3, z 3.6), with a lift-door opening on arrival | foot of the granite steps (x 0.45, z -3.98): "Go up the steps to the Auditorium" |
| Auditorium | `auditorium/` | 25 | the main entrance door (x 6.47, z 1.43), facing the stage | back door (x 7.93, z 1.32): "Back to the 3rd floor lobby", which arrives at the foot of the steps |

The door swaps rooms in place: the other room downloads in the background, and search lists places in both rooms. A route to a place in the other room goes to the door first, then continues on the other room's grid. Start points, doors and arrival text are in each room's `assets/manifest.json` (`spawns`, `doors`, `arrival`). Places are in `assets/pois.json`, reviewed by hand from the automatic suggestions in `assets/pois_suggested.json`.

## Rooms, not floors

The venue is multi-room. It is not continuous multi-floor walking. Each room has its own collision grid with a floor height per 10 cm cell, so the eye follows the raked auditorium seating. The granite steps between the lobby and the auditorium can't be walked. A door at the foot of the steps moves you between the two separately reconstructed rooms.

## Gaussian counts

| Stage | Lobby | Auditorium |
|---|---:|---:|
| After training (gsplat MCMC cap) | 1,500,000 | 1,500,000 |
| Floaters removed (STEP 3) | 0, skipped: 15.5% flagged, over the 5% safety limit | 10,201 |
| After cleaning and best-first trim (STEP 3) | 245,677 | 397,907 |
| Sent to a PC with a graphics card | 244,173 + 6,049 floor patch = **250,222** | 1,500,000 (2 files, SH 1, uncleaned) + 2,428 floor patch |
| Sent to built-in graphics and phones | same as above | 397,032 (SH 1, cleaned) + 2,428 floor patch |

The first three rows come from the STEP 3 logs in [`docs/round3-logs/`](../../docs/round3-logs). The last two rows are read from the `.spz` file headers. The live viewer shows the delivered count.

A streamed level-of-detail build (`round3_auditorium_full_sh3-lod.rad`, 89 MB) was tried for built-in graphics. Cloudflare Pages allows 25 MB per file, so it is not deployed or committed. Built-in graphics get the 397,032-splat build instead. Locally, `?rad=1` forces it if the file is present.

## Training scores (held-out frames)

| Room | Images | PSNR | SSIM | LPIPS | Training |
|---|---|---|---|---|---|
| Lobby | 676 | 21.32 dB (24.91 colour-corrected) | 0.903 | 0.205 | 47 min |
| Auditorium | 2,308 | 22.18 dB (23.99 colour-corrected) | 0.789 | 0.362 | 1 h 10 min |

Both rooms were trained with gsplat MCMC for 30,000 steps (`src/training/kaggle/STEP2_stack3_mcmc_kaggle.ipynb` settings). The raw training and evaluation logs are on the training machine and are not in this repo.

## Navigation check

`node --test tests/round3.test.js` uses the committed grids and places. Every place is found by its own name (20/20 lobby, 25/25 auditorium). Every place, the start point and the door reach each other on walkable cells: 462 directed routes in the lobby and 702 in the auditorium, none crossing a blocked cell. This proves the saved maps are connected. It does not measure real-world distance accuracy.

## Known limits

- The lobby landing at the top of the granite steps is not walkable. The door replaces climbing the steps.
- The auditorium seating tiers come out flatter than the real ones: about 0.8 m total rise against about 1.5 m.
- The auditorium is soft near the back door, where the camera poses came from the weaker part of the combined COLMAP model.
- Use Chrome or Edge. Firefox draws splats much slower, and the site says so.
- On a laptop with two GPUs, set Chrome to High performance in Windows Settings > System > Display > Graphics.

## Rebuild this folder

```
python scripts/make_venue.py <empty venue folder with a copy of venue.json>
```

It reads `venue.json` (rooms, assets, spawns, doors) and copies each room from its finished STEP 3 run in `workspace/runs/`, which is not in git. A rebuild needs those run folders on the machine. It refuses to overwrite an existing room folder. Steps are in the [multi-room guide](../../docs/multi-room-guide.md).
