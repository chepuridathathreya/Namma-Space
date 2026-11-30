# WildAnySplat: instant splats that remove people (experimental, failed at house scale)

**Status:** tried on 30 Nov 2026. **Not used for any live scene.** The live scenes still use COLMAP and splatfacto training.

## Why we tried it

Two weak points of our pipeline:

1. **Time.** COLMAP plus training takes about 76 minutes for the 4K scene (50 min 7 s COLMAP on a laptop, 25 min 34 s training on a T4).
2. **People.** Anyone who walks through the capture is baked into the splat as a ghost. A public building (Round 3) will never be empty.

[WildAnySplat](https://wildanysplat.github.io/) (SIGGRAPH Asia 2026, Huawei Noah's Ark Lab, [arXiv 2611.31023](https://arxiv.org/abs/2611.31023)) promises both: a splat from a few photos in seconds, with **no training and no camera solving**, and a learned mask that drops people and moving objects. It builds on AnySplat with a VGGT-Omega backbone.

## What we did

1. `WILDANYSPLAT_TEST_kaggle.ipynb` installs it on a free Kaggle T4 (torch 2.6, gsplat 1.4.0 built on Kaggle) and runs it.
2. **People test:** 6 photos of the public NeRF On-the-Go `corner` scene, where a person and a robot dog move through the shots.
3. **House test:** `pick_overlap_photos.py` picked 60 sharp, overlapping photos from our 79 4K photos (95.9% of the COLMAP points covered) and split them into 15 room groups of 6. Each group ran on Kaggle.
4. `wildanysplat_to_step3.py` placed each room piece onto the real COLMAP cameras of the 4K scene (a similarity fit on the 6 cameras), merged them and wrote a STEP 2 style result zip. **STEP 3 and STEP 4 ran unchanged** on it: alignment, collision grid, Spark export and all 15 places.
5. We ran the house twice: people filter on (`fusion_mode: static`) and off (`fusion_mode: anysplat`).

## Results

### It does remove people

![person and robot dog removed](img/wild_people_removed.jpg)

Left: input photo. Right: WildAnySplat render from the same camera. The person (top) is gone and the background behind them is filled in. The robot dog (bottom) is mostly gone; a smudge stays where no other photo saw the floor behind it.

### Single rooms look good, also between the photos

![views between the photos, four room groups](img/wild_rooms_inbetween.jpg)

Frames from the in-between camera path of four room groups. 15 of 15 groups reconstructed: [all groups](img/wild_room_groups.jpg).

### The whole house failed

![COLMAP vs WildAnySplat at six places](img/wild_vs_colmap_places.jpg)

The same six places in the live COLMAP scene (left) and the merged WildAnySplat house (right), flown to with the site's own **Fly there** button. The WildAnySplat house is patchy, smeared and in places empty: the TV cannot be read and the kitchen wall cabinet is missing.

### Numbers (same 4K capture, same T4)

| Route | Camera solving | Reconstruction | Total | Quality | People in the capture |
|---|---|---|---|---|---|
| **COLMAP + splatfacto (live)** | 50 min 7 s, laptop CPU | 25 min 34 s training | ~76 min | **29.12 dB** held-out PSNR, sharp | baked in as ghosts |
| LingBot v1 + splatfacto | 4 min 42 s, T4 | 18 min 5 s training | ~23 min | 20.98 dB held-out PSNR, soft ([report](../lingbot/README.md)) | baked in as ghosts |
| **WildAnySplat** | none needed (COLMAP poses used only to place the pieces) | **31 s per room group, no training** (15 groups: 7 min 45 s) | **~8 min** | single rooms good; **merged house failed** (figure above); no held-out PSNR measured | **removed** |

- 13 of 15 room pieces landed within 1 to 5 cm of their COLMAP cameras. Two were dropped: 65 cm and 27 cm off, both at gaps where the photo walk moved to a new room.
- STEP 3 alignment passed: median 0.10 m from the COLMAP points (limit 0.4 m).
- People filter off: 9.84 M splats against 9.81 M, and the six places look the same. The filter is not what made the holes.
- On a T4 float16 gives NaN and bfloat16 fails; **float32 with 6 views** works (paper: 6.18 / 8.03 / 10.13 / 11.81 GB peak at 3 / 6 / 9 / 12 views in float16).

## Why it failed at house scale

1. **One guess, no correction.** Each piece comes from one forward pass over 6 photos at 448 x 448. Our live scene is trained for 30,000 steps on 954 frames and checked against every one of them.
2. **Built from voxels.** Every pixel becomes a blob that is snapped into a 3D grid of small cubes. Up close this looks blocky, and surfaces only seen at an angle stay empty.
3. **Places are seen from new angles.** The place cameras sit close and to the side, far from where the 6 photos of a group were taken. Near the photos it looks good; away from them it falls apart.
4. **13 overlapping pieces.** Neighbouring pieces have slightly different colours and offsets, which shows as smears.
5. **STEP 3 keeps 700,000 of 9.8 million blobs**, ranked by opacity times size, so the largest, blurriest blobs survive.

## Why we did not adopt it

Reconstruction quality is judged first, and at house scale WildAnySplat is far below COLMAP + training, and below LingBot too. What it does well (people removal, no training) is real, so the useful next step is to use its people masks to clean the frames **before** our normal COLMAP and training, not to replace them.

## Files

| File | Role |
|---|---|
| `WILDANYSPLAT_TEST_kaggle.ipynb` | Installs and runs WildAnySplat on a free Kaggle T4: one scene (cells 1-7) or every room group (cell 8) |
| `pick_overlap_photos.py` | Picks sharp, overlapping photos from a STEP 1 run and splits them into groups of 6 |
| `wildanysplat_to_step3.py` | Places the room pieces on the COLMAP cameras, merges them and writes a result zip for STEP 3 |
| `img/` | The figures above |

Commands for the house test:

```
python experimental/wildanysplat/pick_overlap_photos.py --run C:\namma_runs\vid_20261114_142211 --out wildanysplat_4k_rooms
# upload wildanysplat_4k_rooms.zip to Kaggle, run notebook cells 1-3, 5 and 8, download the parts and unzip them into one folder
python experimental/wildanysplat/wildanysplat_to_step3.py --results <unzipped parts folder> --max-residual-m 0.1
python src/pipeline/step3_finish.py --result workspace/runs/vid_20261114_142211_wild/vid_20261114_142211_wild_wildanysplat_result.zip
```

## Upstream

- Code: https://github.com/wildanysplat/WildAnySplat (inference only; the VGGT-Omega backbone has a non-commercial research licence)
- Weights: https://huggingface.co/richardoshaw/WildAnySplat
- Paper: https://arxiv.org/abs/2611.31023
