# LingBot: a faster replacement for COLMAP (experimental)

**Status:** tried on 29 Nov 2026. Not used for any live scene. The live scenes still use COLMAP.

## Why we tried it

STEP 1 solves where the camera was for every frame. With COLMAP this is the slowest part of the pipeline. For the 4K scene it took 52 min 45 s on a laptop, and COLMAP itself took 50 min 7 s of that.

[LingBot-Map](https://github.com/Robbyant/lingbot-map) is a neural network that predicts camera positions and a point cloud straight from the frames. It runs on a free cloud GPU in a few minutes. If it were good enough, it could replace COLMAP in STEP 1.

## What we did

1. `pack_lingbot_test.py` picks the sharpest frames of the 4K video, shrinks them and zips them into a small upload.
2. `LINGBOT_TEST_kaggle.ipynb` or `LINGBOT_TEST_colab.ipynb` runs LingBot-Map v1 on a free T4 GPU and returns the camera poses and a point cloud.
3. `lingbot_to_step2.py` turns that output into COLMAP files and finds the floor and the scale. It then builds the collision grid and writes a normal STEP 2 bundle.
4. The bundle is trained with the normal STEP 2 notebook in `src/training/`. With `PROFILE = 'auto'`, that notebook picks extra pose refinement for LingBot bundles.

Step-by-step commands are in [RUN_STEPS.md](RUN_STEPS.md).

## Results

Same room and same 4K capture. Scores are measured on frames held out from training.

| Camera solving | Solve time | Frames | Training | PSNR | SSIM | LPIPS | Gaussians |
|---|---|---:|---:|---:|---:|---:|---:|
| **COLMAP (live)** | 50 min 7 s, laptop CPU | 954 | 25 min 34 s | **29.12 dB** | **0.912** | **0.144** | 394,846 |
| LingBot v1, default training | 4 min 42 s, T4 GPU | 240 | 18 min 5 s | 20.98 dB | 0.687 | 0.281 | 418,520 |
| LingBot v1, pose refinement | same poses | 240 | 61 min 8 s | 18.63 dB | 0.670 | 0.338 | 1,134,078 |

- **Speed:** camera solving was about **10 times faster** (4 to 5 min against 50 min).
- **Quality:** about **8 dB lower**. The renders look softer and show more stray Gaussians.
- **Not an equal test:** the LingBot runs used 240 frames and no extra photos. COLMAP used 954 frames plus 79 photos.
- **Pose refinement:** this run moves only the training cameras, so its held-out score may understate how it looks.

## Why it is on hold

- Reconstruction quality is judged first in this challenge, and COLMAP is clearly better today.
- LingBot-Map v2 is the newer version, but it needs a newer GPU (Ampere or later, bfloat16) than the free T4.

## What could make it work

- Feed LingBot more frames (closer to the 954 COLMAP used), or run v2 on a bigger cloud GPU.
- Use the LingBot poses as a starting point for COLMAP instead of a replacement.

## Files

| File | Role |
|---|---|
| `pack_lingbot_test.py` | Packs sharp frames into a small upload |
| `LINGBOT_TEST_kaggle.ipynb`, `LINGBOT_TEST_colab.ipynb` | Runs LingBot-Map on a free GPU |
| `lingbot_to_step2.py` | Converts the LingBot output into a STEP 2 bundle |
| `RUN_STEPS.md` | Full commands |

The scripts reuse the main pipeline in `src/pipeline/` (sharp frame picking, video probing, collision grid).

## Upstream

- LingBot-Map v1: https://github.com/Robbyant/lingbot-map
- LingBot-Map v2: https://github.com/Robbyant/lingbot-map-v2
