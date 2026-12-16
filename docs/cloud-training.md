# Training on a free cloud GPU (STEP 2)

STEP 2 needs an NVIDIA GPU. Without one, train in a free notebook. The notebooks are in `src/training/`, one folder per service.

| Notebook | GPU | What it trains |
|---|---|---|
| `kaggle/STEP2_stack3_mcmc_kaggle.ipynb` | free Kaggle GPU; bundle zip uploaded as a private Kaggle Dataset | **Stack 3**, used for Round 3: gsplat MCMC with depth loss and a bilateral grid, fixed splat budget. Timed on the remote Blackwell GPU (47 min for 676 images); not timed on a T4 |
| `kaggle/STEP2_default_kaggle.ipynb` | free Kaggle T4 (about 30 GPU hours a week), about 25 minutes | the normal splatfacto training used in earlier rounds |
| `colab/STEP2_default_colab.ipynb` | free Colab T4, about 25 minutes; bundle zip in a Google Drive folder named `namma` | the normal splatfacto training |

`src/training/remote/` holds the scripts STEP 1 packs into the zip for training on your own GPU PC (`STEP2_train_on_remote.sh`, `RUN_NEW_BUNDLE.sh`).

Older and side notebooks live in `experimental/training/`: the earlier QUALITY profile, STEP 1 and STEP 2 in one run, floater clean-up, and making RAD streaming files.

## Steps

1. Run STEP 1 on your computer (`scripts/windows/step1_prepare.bat` or `python src/pipeline/step1_prepare.py`). It writes `workspace/to_gpu/<scene>_to_remote.zip`.
2. Upload that zip and run the notebook: 30,000 steps take about 25 minutes with the default notebook on a T4. Set `ITERS = 2000` for a quick test.
3. Download the result zip into `workspace/from_gpu/`.
4. Run STEP 3 (`scripts/windows/step3_finish.bat` or `python src/pipeline/step3_finish.py`).

## Settings to know

- The notebooks set `DOWNSCALE = 2`, so training sees half-size images (about 960 px wide). This keeps memory within a T4. The Room scene at full 1080p peaked at 16,251 MiB on a larger card, so full size will probably not fit a 16 GB T4.
- On the 4K scene both notebooks gave the same score (Kaggle 29.12 dB, Colab 29.12 dB), so results do not depend on the platform.
