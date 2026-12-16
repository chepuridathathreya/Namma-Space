# LingBot-Map Fast Pipeline Guide (Colab & Kaggle -> Step 2 -> Step 3 -> Step 4)

This folder contains the standalone **LingBot-Map (`v1` / `v2`)** test notebooks plus the complete bridge back into your existing **Step 2 (`splatfacto`) -> Step 3 (`.spz` + collision) -> Step 4 (POIs + A\* Navigation)** pipeline, without altering `step1_prepare.py` or your Round 2 submission.

---

## Why This Pipeline Exists (Replacing 50–60+ Min COLMAP with ~4 Min GPU Pose Solving)

- **Traditional Step 1 (`step1_prepare.py`):** Runs COLMAP on CPU/laptop (~50–60+ minutes) before Step 2.
- **LingBot Step 1 (`LINGBOT_TEST_*` + `lingbot_to_step2.py`):**
  1. Shrinks raw 4K video + extra photos on your laptop into a `~8–10 MB` sharp-frame pack (`pack_lingbot_test.py`).
  2. Solves all camera poses (`poses_c2w.json`) and a dense 2M-point cloud (`pointcloud.ply`) on a free Kaggle/Colab T4 GPU in **~4 minutes** (`LINGBOT_TEST_kaggle.ipynb` / `LINGBOT_TEST_colab.ipynb`).
  3. Converts LingBot's output into metric, floor-leveled (`Y = 0`) COLMAP binaries, `world.json`, `_collision.json`, and a standard `*_to_remote.zip` (`lingbot_to_step2.py`) so your **existing STEP 2 notebooks (`experimental/training/QUALITY_STEP2_*.ipynb`), `step3_finish.py`, and `step4_tag_places.py` run unchanged**.

### GPU Compatibility (`MODEL_VERSION = 'auto'`)

| Cloud GPU | Compute Cap | What runs | Why |
|---|---|---|---|
| **Colab Free / Kaggle `T4 x2`** | `sm_75` (16 GB) | **`Robbyant/lingbot-map` (v1)** (`--use_sdpa`, FP16) | `lingbot-map-v2` hard-requires `bfloat16` + FlashInfer FA2 (`sm_80+`). |
| **Colab Pro `L4` / `A100`** | `sm_89` / `sm_80` (24–40+ GB) | **`Robbyant/lingbot-map-v2`** (`FlashInfer` FA2, BF16) | Full Ampere/Ada hardware `bfloat16` support. |

---

## End-to-End Steps

### Stage A — Pack Video & Extra Photos Locally (~8.4 MB instead of 4.17 GB)

```bash
python experimental/lingbot/pack_lingbot_test.py
```

Or specify custom paths:

```bash
python experimental/lingbot/pack_lingbot_test.py --video path/to/video.mp4 --photos path/to/photos
```

Output: `workspace/to_gpu/<video>_lingbot_test.zip` (`188` sharpest video frames + up to `50` extra photos at `768 px` wide).

---

### Stage B — Run LingBot-Map on Kaggle or Google Colab (~4 Minutes)

#### On Kaggle (`experimental/lingbot/LINGBOT_TEST_kaggle.ipynb`)
1. `kaggle.com > Datasets > New Dataset` (Private) -> upload `*_lingbot_test.zip` from `workspace/to_gpu/`.
2. `Code > New Notebook > File > Import Notebook` -> pick `experimental/lingbot/LINGBOT_TEST_kaggle.ipynb`.
3. Right sidebar: **Input > Add Input** (your dataset), **Accelerator > GPU T4 x2**, **Internet > On**.
4. Run all cells.
5. Download `/kaggle/working/lingbot_<scene>_v1_result.zip` (via Output panel `⋮ -> Download` or a `%cd /kaggle/working` `FileLink(...)` cell).

#### On Google Colab (`experimental/lingbot/LINGBOT_TEST_colab.ipynb`)
1. Upload `*_lingbot_test.zip` to Google Drive `My Drive > namma > lingbot_test`.
2. Open `colab.research.google.com > File > Upload notebook` -> pick `experimental/lingbot/LINGBOT_TEST_colab.ipynb`.
3. **Runtime > Change runtime type > L4 / A100** (for `v2`) or **T4 GPU** (for `v1`).
4. Run all cells -> download `lingbot_<scene>_<v1|v2>_result.zip` from Drive.

---

### Stage C — Convert LingBot Output into a Standard Step 2 Bundle (~5–30 Seconds on Laptop)

**If you used the fast `*_lingbot_test.zip`:**
```bash
python experimental/lingbot/lingbot_to_step2.py \
  --lingbot-zip "C:\Users\...\Downloads\lingbot_hallway_test_v1_result.zip" \
  --frames-zip "workspace/to_gpu/vid_20261114_142211_lingbot_test.zip" \
  --scene hallway_lingbot
```

**If you ran Colab/Kaggle on uncompressed raw video + raw photos (no `--frames-zip`):**
```bash
python experimental/lingbot/lingbot_to_step2.py \
  --lingbot-zip "C:\Users\...\Downloads\lingbot_hallway_test_v1_result(1).zip" \
  --scene hallway_colab
```
It automatically reads `frames_manifest.json` inside your result zip and extracts the exact frame numbers (`#idx`) and extra photos locally from your PC.

What this writes:
- `workspace/runs/<scene>/colmap/best/{cameras.bin, images.bin, points3D.bin}`
- `workspace/runs/<scene>/world/{world.json, <scene>_collision.json, <scene>_collision_preview.png}` (metric scale + floor `Y = 0` computed via `build_collision_from_colmap.py`)
- `workspace/to_gpu/<scene>_to_remote.zip` (`~33 MB`, exact format expected by STEP 2 notebooks (`experimental/training/QUALITY_STEP2_*.ipynb`))

---

### Stage D — Train 3D Gaussian Splatting (`QUALITY_STEP2_kaggle.ipynb` / `colab.ipynb` — UNCHANGED)

**Yes — upload `workspace/to_gpu/<scene>_to_remote.zip` straight to your existing Step 2 notebook:**
1. Upload `hallway_lingbot_to_remote.zip` as a new Private Kaggle Dataset (or into Drive `My Drive > namma` for Colab).
2. Open **`experimental/training/QUALITY_STEP2_kaggle.ipynb`** (or `QUALITY_STEP2_colab.ipynb`).
3. Leave `DOWNSCALE = 2`, `CACHE = 'cpu'`, `ITERS = 30000` (or `2000` for a fast 2-minute sanity test; `238` frames at `518×294` trains fast!).
4. Run all cells -> download `<scene>_default_result.zip` into `workspace/from_gpu/`.

---

### Stage E — Finish Web Asset & Tag POIs (Steps 3 & 4 — UNCHANGED)

```bash
python src/pipeline/step3_finish.py
python src/pipeline/step4_tag_places.py
```

Wait for Step 3 to pack `.spz` + refine `<scene>_collision.json`, then tag places (`?edit=1`) and walk/navigate in the browser just like your COLMAP-built scenes.
