import argparse
import glob
import json
import os
import re
import shutil
import sys
import zipfile

import numpy as np
from scipy.spatial.transform import Rotation

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(REPO, "src", "pipeline"))
from build_collision_from_colmap import read_images
from finish_scene import read_ply_vertices, write_ply_vertices

FIELDS = ["x", "y", "z", "f_dc_0", "f_dc_1", "f_dc_2", "opacity", "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"]


def fit_sim3(R_pred, C_pred, R_true, C_true):
    U, _, Vt = np.linalg.svd(sum(rt @ rp.T for rp, rt in zip(R_pred, R_true)))
    R = U @ np.diag([1, 1, np.linalg.det(U @ Vt)]) @ Vt
    mp, mt = C_pred.mean(0), C_true.mean(0)
    P = (C_pred - mp) @ R.T
    s = float((P * (C_true - mt)).sum() / max((P * P).sum(), 1e-12))
    return s, R, mt - s * R @ mp


def self_check():
    rng = np.random.default_rng(1)
    R0 = Rotation.random(random_state=2).as_matrix()
    s0, t0 = 2.5, np.array([1.0, -2.0, 0.5])
    R_pred = Rotation.random(6, random_state=3).as_matrix()
    C_pred = rng.normal(size=(6, 3))
    s, R, t = fit_sim3(R_pred, C_pred, [R0 @ r for r in R_pred], s0 * C_pred @ R0.T + t0)
    assert abs(s - s0) < 1e-9 and np.allclose(R, R0) and np.allclose(t, t0), "sim3 self-check failed"


def photo_name(file_name):
    found = re.search(r"photo_\d+\.\w+", file_name)
    return found.group(0) if found else file_name


def convert_group(folder, colmap, world_scale):
    cams = np.load(os.path.join(folder, "cameras.npz"))
    names = [photo_name(str(n)) for n in cams["image_files"]]
    missing = [n for n in names if n not in colmap]
    if missing:
        raise ValueError(f"no COLMAP pose for {missing}")
    c2w = cams["c2w"]
    R_true = [colmap[n][0].T for n in names]
    C_true = np.array([-colmap[n][0].T @ colmap[n][1] for n in names])
    s, R, t = fit_sim3(c2w[:, :3, :3], c2w[:, :3, 3], R_true, C_true)
    residual_m = float(np.sqrt(((s * c2w[:, :3, 3] @ R.T + t - C_true) ** 2).sum(1).mean()) * world_scale)
    v = read_ply_vertices(os.path.join(folder, "gaussians.ply"))
    out = np.empty(len(v), [(f, "<f4") for f in FIELDS])
    X = np.column_stack([v["x"], v["y"], v["z"]]).astype(np.float64)
    out["x"], out["y"], out["z"] = (s * X @ R.T + t).T
    q = np.column_stack([v["rot_0"], v["rot_1"], v["rot_2"], v["rot_3"]]).astype(np.float64)
    q /= np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-9)
    q2 = (Rotation.from_matrix(R) * Rotation.from_quat(q[:, [1, 2, 3, 0]])).as_quat()[:, [3, 0, 1, 2]]
    for j in range(4):
        out[f"rot_{j}"] = q2[:, j]
    for j in range(3):
        out[f"scale_{j}"] = np.asarray(v[f"scale_{j}"], np.float64) + np.log(s)
        out[f"f_dc_{j}"] = v[f"f_dc_{j}"]
    out["opacity"] = v["opacity"]
    return out, residual_m, names


def main():
    ap = argparse.ArgumentParser(description="WildAnySplat group results -> one splat in the COLMAP frame of an existing run -> STEP 3 result zip")
    ap.add_argument("--results", required=True, help="folder or zip holding group_XX/{cameras.npz,gaussians.ply}")
    ap.add_argument("--source-run", default=os.path.join(REPO, "workspace", "runs", "vid_20261114_142211"))
    ap.add_argument("--scene", default="vid_20261114_142211_wild")
    ap.add_argument("--max-residual-m", type=float, default=0.3, help="skip a group whose cameras land further than this from COLMAP (m)")
    a = ap.parse_args()
    self_check()

    src_scene = os.path.basename(os.path.normpath(a.source_run))
    if a.scene == src_scene:
        sys.exit("STOP: --scene must differ from the source run so the live scene is never overwritten")
    work = os.path.join(REPO, "tmp", f"{a.scene}_unpacked")
    results = a.results
    if results.lower().endswith(".zip"):
        with zipfile.ZipFile(results) as z:
            z.extractall(work)
        results = work
    groups = sorted({os.path.dirname(p) for p in glob.glob(os.path.join(results, "**", "cameras.npz"), recursive=True)})
    if not groups:
        sys.exit(f"STOP: no group folders with cameras.npz under {results}")

    names, Rs, ts = read_images(os.path.join(a.source_run, "colmap", "best", "images.bin"))
    colmap = {n: (R, t) for n, R, t in zip(names, Rs, ts)}
    world = json.load(open(os.path.join(a.source_run, "world", "world.json")))

    parts, used = [], []
    for g in groups:
        try:
            out, residual, photos = convert_group(g, colmap, world["scale"])
        except (ValueError, KeyError, OSError) as exc:
            print(f"   {os.path.basename(g)}: SKIPPED ({exc})")
            continue
        ok = residual <= a.max_residual_m
        print(f"   {os.path.basename(g)}: camera fit error {residual:.3f} m, {len(out):,} splats -> {'used' if ok else 'SKIPPED'}")
        if ok:
            parts.append(out)
            used.append(os.path.basename(g))
    if not parts:
        sys.exit("STOP: no group lined up with the COLMAP cameras")
    merged = np.concatenate(parts)
    print(f"   merged {len(used)} of {len(groups)} groups: {len(merged):,} splats")

    run_dir = os.path.join(REPO, "workspace", "runs", a.scene)
    os.makedirs(os.path.join(run_dir, "world"), exist_ok=True)
    shutil.copyfile(os.path.join(a.source_run, "world", "world.json"), os.path.join(run_dir, "world", "world.json"))
    shutil.copyfile(os.path.join(a.source_run, "world", f"{src_scene}_collision.json"), os.path.join(run_dir, "world", f"{a.scene}_collision.json"))
    shutil.copytree(os.path.join(a.source_run, "colmap", "best"), os.path.join(run_dir, "colmap", "best"), dirs_exist_ok=True)

    ply_path = os.path.join(run_dir, "wildanysplat_merged.ply")
    write_ply_vertices(ply_path, merged)
    zip_path = os.path.join(run_dir, f"{a.scene}_wildanysplat_result.zip")
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=3) as z:
        z.write(ply_path, "splat.ply")
        z.writestr("dataparser_transforms.json", json.dumps({"transform": [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0]], "scale": 1.0}))
        z.writestr("scene.json", json.dumps({"scene": a.scene}))
        z.writestr("timing.txt", f"platform: kaggle wildanysplat\ngroups: {len(used)} of {len(groups)} ({' '.join(used)})\nsplats: {len(merged)}\n")
    print(f"STEP 3 input ready: {zip_path}")
    print(f'next: python src/pipeline/step3_finish.py --result "{zip_path}" --title "4K WildAnySplat"')


if __name__ == "__main__":
    main()
