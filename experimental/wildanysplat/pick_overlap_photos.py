import argparse
import os
import shutil
import struct
import zipfile

import cv2
import numpy as np

ap = argparse.ArgumentParser(description="pick sharp, overlapping photos that cover a STEP 1 run and split them into WildAnySplat groups of 6")
ap.add_argument("--run", required=True, help="STEP 1 run folder with frames/ and colmap/best/")
ap.add_argument("--out", required=True, help="output folder; a .zip with the same name is written next to it")
ap.add_argument("--coverage", type=float, default=0.95)
args = ap.parse_args()
MIN_SHARE = 0.25
GROUP, STEP = 6, 4


def read_images_with_points(path):
    out = {}
    with open(path, "rb") as f:
        for _ in range(struct.unpack("<Q", f.read(8))[0]):
            f.read(4 + 8 * 7 + 4)
            name = b""
            while (c := f.read(1)) != b"\x00":
                name += c
            n2d = struct.unpack("<Q", f.read(8))[0]
            data = np.frombuffer(f.read(24 * n2d), dtype=[("x", "<f8"), ("y", "<f8"), ("id", "<i8")])
            out[name.decode()] = set(int(i) for i in data["id"] if i >= 0)
    return out


seen = {n: p for n, p in read_images_with_points(os.path.join(args.run, "colmap", "best", "images.bin")).items() if n.startswith("photo_")}
sharp = {n: cv2.Laplacian(cv2.imread(os.path.join(args.run, "frames", n), cv2.IMREAD_GRAYSCALE), cv2.CV_64F).var() for n in seen}
median_sharp = np.median(list(sharp.values()))
pool = {n: p for n, p in seen.items() if sharp[n] >= 0.5 * median_sharp and len(p) > 50}
universe = set().union(*pool.values())

chosen = [max(pool, key=lambda n: len(pool[n]) * sharp[n] ** 0.25)]
covered = set(pool[chosen[0]])
while len(covered) < args.coverage * len(universe):
    best, best_score, fallback, fallback_score = None, 0.0, None, 0.0
    for n, pts in pool.items():
        if n in chosen:
            continue
        share = max(len(pts & pool[c]) for c in chosen) / len(pts)
        gain = len(pts - covered)
        if gain == 0:
            continue
        score = gain * sharp[n] ** 0.25
        if share >= MIN_SHARE and score > best_score:
            best, best_score = n, score
        if score > fallback_score:
            fallback, fallback_score = n, score
    best = best or fallback
    if best is None:
        break
    chosen.append(best)
    covered |= pool[best]
chosen.sort()
print(f"{len(seen)} photos, {len(pool)} sharp enough, picked {len(chosen)} covering {len(covered) / len(universe):.1%} of the 3D points")

starts = list(range(0, max(1, len(chosen) - GROUP) + 1, STEP))
if starts[-1] + GROUP < len(chosen):
    starts.append(len(chosen) - GROUP)
os.makedirs(args.out, exist_ok=True)
for g, s in enumerate(starts):
    members = chosen[s:s + GROUP]
    gdir = os.path.join(args.out, f"group_{g:02d}")
    os.makedirs(gdir, exist_ok=True)
    for i, name in enumerate(members):
        shutil.copyfile(os.path.join(args.run, "frames", name), os.path.join(gdir, f"{i:02d}_{name}"))
    print(f"group_{g:02d}: {members}")

with zipfile.ZipFile(args.out + ".zip", "w", zipfile.ZIP_STORED) as archive:
    for root, _, files in os.walk(args.out):
        for f in sorted(files):
            archive.write(os.path.join(root, f), os.path.relpath(os.path.join(root, f), args.out))
print("upload to Kaggle:", args.out + ".zip")
