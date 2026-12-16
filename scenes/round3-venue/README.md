# Round 3 venue: 3rd floor lobby and auditorium

One website, two rooms joined by a door. Open `index.html` through a web server. It goes straight to the lobby.

```
python scripts/serve_venue.py 8790 scenes/round3-venue
```

Then open http://localhost:8790/ in Chrome. The server supports byte ranges, which the streamed `.rad` file needs. Plain `python -m http.server` does not.

## Rooms

| Room | Folder | Starts at | Door |
|---|---|---|---|
| Lobby, 3rd floor | `lobby/` | the lift area (x -2.3, z 3.6), with a lift-door opening on arrival | foot of the granite steps (x 0.45, z -3.98): "Go up the steps to the Auditorium" |
| Auditorium | `auditorium/` | the main entrance door (x 6.47, z 1.43), facing the stage | back door (x 7.93, z 1.32): "Back to the 3rd floor lobby", which arrives at the foot of the steps |

Press `E` or tap the button to go through a door. The start points, doors and loading text are in each room's `assets/manifest.json` (`spawns`, `doors`, `arrival`).

## What each device loads (auditorium)

| Device | File | Splats |
|---|---|---|
| PC with a graphics card | `round3_auditorium_sh1_1of2.spz` + `2of2.spz`, no LOD | 1,500,000 |
| PC with built-in graphics (Intel, AMD Radeon Graphics) | `round3_auditorium_full_sh3-lod.rad`, streamed, built with Spark `build-lod` | budget 400,000, lowered if slow |
| Phone | `round3_auditorium_mobile_sh1.spz` | 397,032 cleaned splats, all drawn |

The lobby is one file for all devices (`round3_lobby_sh3_1of1.spz`, 245,677 splats).

## Training scores (held-out frames)

| Room | Images | PSNR | SSIM | LPIPS | Training |
|---|---|---|---|---|---|
| Lobby | 676 | 21.32 dB (24.91 colour-corrected) | 0.903 | 0.205 | 47 min |
| Auditorium | 2,308 | 22.18 dB (23.99 colour-corrected) | 0.789 | 0.362 | 1 h 10 min |

## Known limits

- The lobby landing at the top of the granite steps is not walkable. The door replaces climbing the steps.
- The auditorium is soft near the back door, where the camera poses came from the weaker part of the combined COLMAP model.
- Places are not tagged yet. Suggestions from the automatic finder are in `lobby/assets/pois_suggested.json` and its `poi_photos/`, for review in STEP 4.
- Use Chrome or Edge. Firefox draws splats much slower, and the site says so.
- On a laptop with two GPUs, set Chrome to High performance in Windows Settings > System > Display > Graphics.
- Not deployed. Cloudflare Pages allows 25 MB per file, so the 89 MB `.rad` must be rebuilt with `build-lod --rad-chunked` first.
- How this folder is rebuilt: `python scripts/make_venue.py scenes/round3-venue` (it refuses to overwrite an existing room folder).
