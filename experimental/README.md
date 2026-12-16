# Experimental

Tools and notebooks we tried. None of them builds a live scene. The live pipeline is `src/pipeline/` (STEP 1 to 5) with the notebooks in `src/training/`.

| Folder | What | Status |
|---|---|---|
| [`training/`](training/) | Earlier and side notebooks: the QUALITY profile, STEP 1 and STEP 2 in one run, floater clean-up, making RAD streaming files | kept for reference; Round 3 used `src/training/kaggle/STEP2_stack3_mcmc_kaggle.ipynb` settings on the remote GPU |
| [`wildanysplat/`](wildanysplat/) | WildAnySplat, instant splats that remove people | tried 30 Nov 2026, failed at house scale |
| [`lingbot/`](lingbot/) | LingBot, a faster replacement for COLMAP | tried 29 Nov 2026, not used |
| [`pipeline/`](pipeline/) | Early helper scripts: a blur detector and a collision mesh builder | replaced by `select_sharp_frames.py` and the walkable grid |
