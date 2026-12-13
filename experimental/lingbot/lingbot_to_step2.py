"""Convert a LingBot-Map result zip into a Step 2 bundle + local STEP 3 run dir.

Supports two input modes automatically:
  1. --frames-zip <*_lingbot_test.zip>  (pre-packed sharp frame zip)
  2. No --frames-zip (raw Colab/Kaggle video + photos run): reads frame indices
     and photo names from frames_manifest.json inside --lingbot-zip and extracts
     the exact frames locally from your video + photo folder.

Writes:
  1. workspace/runs/<scene>/colmap/best/{cameras.bin, images.bin, points3D.bin}
  2. workspace/runs/<scene>/world/{world.json, <scene>_collision.json, ...}
  3. workspace/to_gpu/<scene>_to_remote.zip (ready for the STEP 2 kaggle/colab notebooks)
"""

import argparse
import glob
import io
import json
import os
import shutil
import struct
import subprocess
import sys
import zipfile
from datetime import datetime

import cv2
import numpy as np
from PIL import Image, ImageOps

SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPTS_DIR, "..", ".."))
REMOTE_DIR = os.path.join(REPO_ROOT, "src", "training")
WORKSPACE = os.path.join(REPO_ROOT, "workspace")
PIPELINE_DIR = os.path.join(REPO_ROOT, "src", "pipeline")
sys.path.insert(0, PIPELINE_DIR)
sys.path.insert(0, SCRIPTS_DIR)

from pack_lingbot_test import find_default_inputs  # noqa: E402


def rotmat_to_qvec(R):
    """Convert 3x3 rotation matrix to COLMAP scalar-first quaternion (qw, qx, qy, qz)."""
    Rxx, Ryx, Rzx, Rxy, Ryy, Rzy, Rxz, Ryz, Rzz = R.flat
    K = np.array([
        [Rxx - Ryy - Rzz, 0, 0, 0],
        [Ryx + Rxy, Ryy - Rxx - Rzz, 0, 0],
        [Rzx + Rxz, Rzy + Ryz, Rzz - Rxx - Ryy, 0],
        [Ryz - Rzy, Rzx - Rxz, Rxy - Ryx, Rxx + Ryy + Rzz],
    ]) / 3.0
    eigvals, eigvecs = np.linalg.eigh(K)
    q = eigvecs[[3, 0, 1, 2], np.argmax(eigvals)]
    if q[0] < 0:
        q *= -1.0
    return q / np.linalg.norm(q)


def write_cameras_bin(path, cameras):
    """Write COLMAP PINHOLE (model_id=1) cameras.bin."""
    with open(path, "wb") as f:
        f.write(struct.pack("<Q", len(cameras)))
        for cam_id, width, height, fx, fy, cx, cy in cameras:
            f.write(struct.pack("<IiQQ4d", cam_id, 1, width, height, fx, fy, cx, cy))


def write_images_bin(path, images):
    """Write COLMAP W2C poses into images.bin (with empty 2D point lists)."""
    with open(path, "wb") as f:
        f.write(struct.pack("<Q", len(images)))
        for img_id, qvec, tvec, cam_id, name in images:
            f.write(struct.pack("<i7di", img_id, qvec[0], qvec[1], qvec[2], qvec[3], tvec[0], tvec[1], tvec[2], cam_id))
            f.write(name.encode("utf-8") + b"\x00")
            f.write(struct.pack("<Q", 0))


def read_ply_xyz_rgb(ply_bytes, max_points=180000):
    buf = io.BytesIO(ply_bytes)
    n_verts = 0
    while True:
        line = buf.readline()
        if line.startswith(b"element vertex"):
            n_verts = int(line.split()[-1])
        if line.startswith(b"end_header"):
            break
    dtype = np.dtype([("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("r", "u1"), ("g", "u1"), ("b", "u1")])
    pts = np.frombuffer(buf.read(n_verts * dtype.itemsize), dtype=dtype)
    if len(pts) > max_points:
        idx = np.linspace(0, len(pts) - 1, max_points, dtype=np.int64)
        pts = pts[idx]
    xyz = np.column_stack([pts["x"], pts["y"], pts["z"]]).astype(np.float64)
    rgb = np.column_stack([pts["r"], pts["g"], pts["b"]]).astype(np.uint8)
    return xyz, rgb


def write_points3d_bin(path, xyz, rgb):
    """Write COLMAP points3D.bin with err=0.5 and track_len=3 so collision + nerfstudio load cleanly."""
    with open(path, "wb") as f:
        f.write(struct.pack("<Q", len(xyz)))
        for pid, ((x, y, z), (r, g, b)) in enumerate(zip(xyz, rgb), 1):
            f.write(struct.pack("<Q3d3BdQ", pid, float(x), float(y), float(z), int(r), int(g), int(b), 0.5, 3))
            f.write(struct.pack("<IiIiIi", 1, 0, 2, 0, 3, 0))


def cover_resize_pil(im, target_w, target_h):
    """Match cover-resize + center-crop used by LingBot preprocessing."""
    im = ImageOps.exif_transpose(im).convert("RGB")
    src_w, src_h = im.size
    scale = max(target_w / src_w, target_h / src_h)
    rw = max(target_w, int(round(src_w * scale)))
    rh = max(target_h, int(round(src_h * scale)))
    if (rw, rh) != (src_w, src_h):
        im = im.resize((rw, rh), Image.Resampling.LANCZOS)
    left = (rw - target_w) // 2
    top = (rh - target_h) // 2
    return im.crop((left, top, left + target_w, top + target_h))


def find_newest_lingbot_zip():
    candidates = []
    for folder in (os.path.join(WORKSPACE, "from_gpu"), os.path.expanduser("~/Downloads")):
        if os.path.isdir(folder):
            candidates.extend(glob.glob(os.path.join(folder, "lingbot_*_result*.zip")))
    return max(candidates, key=os.path.getmtime) if candidates else None


def find_file_in_roots(filename, roots):
    for root in roots:
        if not root or not os.path.isdir(root):
            continue
        direct = os.path.join(root, filename)
        if os.path.isfile(direct):
            return direct
        for dirpath, _, files in os.walk(root):
            if filename in files:
                return os.path.join(dirpath, filename)
    return None


def load_frames_from_manifest(manifest, video_path, photos_dir):
    """Reconstruct exact PIL Images for raw video#<idx> / image:<name> manifest entries."""
    needed_video_indices = {}
    photo_sources = {}
    video_name = None

    for item in manifest:
        fname = item["file"]
        src = item.get("source", "")
        if src.startswith("video:") and "#" in src:
            vpart, idx_str = src[len("video:"):].rsplit("#", 1)
            video_name = vpart
            needed_video_indices[int(idx_str)] = fname
        elif src.startswith(("image:", "photo:")):
            photo_sources[fname] = src.split(":", 1)[1]

    resolved = {}
    if needed_video_indices:
        search_roots = [os.path.dirname(video_path)] if video_path else []
        search_roots += [
            os.path.join(REPO_ROOT, "workspace", "video"),
            os.path.join(REPO_ROOT, "scenes", "hallway-bedroom-4k", "data", "video"),
        ]
        if not video_path or not os.path.isfile(video_path):
            video_path = find_file_in_roots(video_name, search_roots)
        assert video_path and os.path.isfile(video_path), f"Could not find source video '{video_name}'. Pass --video <path>."
        print(f"      reading {len(needed_video_indices)} exact frame(s) sequentially from {os.path.basename(video_path)}...")
        cap = cv2.VideoCapture(video_path)
        assert cap.isOpened(), f"Cannot open video: {video_path}"
        max_idx = max(needed_video_indices)
        idx = 0
        while idx <= max_idx:
            if not cap.grab():
                break
            if idx in needed_video_indices:
                ok, bgr = cap.retrieve()
                if ok:
                    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                    resolved[needed_video_indices[idx]] = Image.fromarray(rgb)
            idx += 1
        cap.release()
        missing_v = set(needed_video_indices.values()) - set(resolved)
        assert not missing_v, f"Video ended before extracting frames: {sorted(missing_v)[:5]}"

    if photo_sources:
        photo_roots = [
            photos_dir,
            os.path.join(REPO_ROOT, "workspace", "photos"),
            os.path.join(REPO_ROOT, "scenes", "hallway-bedroom-4k", "data", "extra_photos"),
            os.path.join(REPO_ROOT, "scenes", "hallway-bedroom-4k", "data"),
        ]
        print(f"      loading {len(photo_sources)} original photo(s)...")
        for fname, img_name in photo_sources.items():
            p = find_file_in_roots(img_name, photo_roots)
            assert p, f"Could not find source photo '{img_name}'. Pass --photos <dir>."
            with Image.open(p) as im:
                resolved[fname] = ImageOps.exif_transpose(im).convert("RGB")

    return resolved


def pack_zip(zip_path, source_root, top_name):
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED, compresslevel=3) as archive:
        for folder, _, files in os.walk(source_root):
            for file_name in sorted(files):
                full = os.path.join(folder, file_name)
                arcname = top_name + "/" + os.path.relpath(full, source_root).replace(os.sep, "/")
                kind = zipfile.ZIP_STORED if file_name.lower().endswith((".jpg", ".jpeg", ".png")) else zipfile.ZIP_DEFLATED
                archive.write(full, arcname, compress_type=kind)
    with zipfile.ZipFile(zip_path) as archive:
        if archive.testzip() is not None:
            raise RuntimeError("Zip integrity check failed")


def main():
    default_video, default_photos = find_default_inputs()
    default_lingbot = find_newest_lingbot_zip()

    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--lingbot-zip", default=default_lingbot, help="Result zip from LINGBOT_TEST (defaults to newest in workspace/from_gpu or Downloads)")
    ap.add_argument("--frames-zip", default=None, help="Optional input frame zip (*_lingbot_test.zip); omit for raw video/photos runs")
    ap.add_argument("--video", default=default_video, help="Local source video (used when --frames-zip is omitted)")
    ap.add_argument("--photos", default=default_photos, help="Local extra photos folder (used when --frames-zip is omitted)")
    ap.add_argument("--scene", default=None, help="Scene name (no spaces; auto-named if omitted)")
    ap.add_argument("--camera-height", type=float, default=1.4, help="Phone height above floor while walking (m)")
    ap.add_argument("--max-points", type=int, default=180000, help="Sparse points written to points3D.bin")
    ap.add_argument("--target-width", type=int, default=1920, help="Full-size image width in dataset/images (default: 1920 -> 960px half-size)")
    ap.add_argument("--no-lock-intrinsics", action="store_true", help="Keep per-frame K instead of locking one shared median camera")
    args = ap.parse_args()

    if not args.lingbot_zip or not os.path.isfile(args.lingbot_zip):
        raise SystemExit("Pass --lingbot-zip <path_to_lingbot_result.zip>.")

    scene = (args.scene or "hallway_lingbot").strip()
    run_dir = os.path.join(WORKSPACE, "runs", scene)
    best_dir = os.path.join(run_dir, "colmap", "best")
    world_dir = os.path.join(run_dir, "world")
    stage_root = os.path.join(run_dir, "bundle", f"{scene}_to_remote")
    dataset_dir = os.path.join(stage_root, "dataset")
    images_full = os.path.join(dataset_dir, "images")
    images_half = os.path.join(dataset_dir, "images_2")
    sparse_target = os.path.join(dataset_dir, "colmap", "sparse", "0")
    scripts_target = os.path.join(stage_root, "scripts")

    for d in (best_dir, world_dir, images_full, images_half, sparse_target, scripts_target):
        os.makedirs(d, exist_ok=True)

    with zipfile.ZipFile(args.lingbot_zip) as lzip:
        poses = json.loads(lzip.read("poses_c2w.json"))
        ply_bytes = lzip.read("pointcloud.ply")
        run_info = json.loads(lzip.read("run_info.json")) if "run_info.json" in lzip.namelist() else {}
        manifest = json.loads(lzip.read("frames_manifest.json")) if "frames_manifest.json" in lzip.namelist() else []

    xyz, rgb = read_ply_xyz_rgb(ply_bytes, max_points=args.max_points)
    print(f"[1/4] loaded {len(poses)} LingBot poses + {len(xyz):,} points (version={run_info.get('version', '?')})")

    frames_archive = None
    manifest_images = None
    if args.frames_zip:
        frames_archive = zipfile.ZipFile(args.frames_zip)
    else:
        has_raw_sources = any(
            ("#" in item.get("source", "")) or item.get("source", "").startswith(("image:", "photo:"))
            for item in manifest
        )
        if has_raw_sources:
            manifest_images = load_frames_from_manifest(manifest, args.video, args.photos)
        else:
            pack_zips = sorted(glob.glob(os.path.join(WORKSPACE, "to_gpu", "*_lingbot_test.zip")), key=os.path.getmtime)
            assert pack_zips, "Pass --frames-zip <*_lingbot_test.zip> or ensure raw video/photos manifest is present."
            frames_archive = zipfile.ZipFile(pack_zips[-1])

    cameras = []
    images_bin = []
    proc_sizes = set()

    Ks_all = np.array([rec["K"] for rec in poses], dtype=np.float64)
    w_proc0 = int(round(float(np.median(Ks_all[:, 0, 2])) * 2.0))
    h_proc0 = int(round(float(np.median(Ks_all[:, 1, 2])) * 2.0))
    w_full_shared = max(w_proc0 * 2, int(round(args.target_width / 2) * 2))
    h_full_shared = max(h_proc0 * 2, int(round(w_full_shared * h_proc0 / w_proc0 / 2) * 2))
    w_half_shared, h_half_shared = w_full_shared // 2, h_full_shared // 2

    lock_k = not args.no_lock_intrinsics
    if lock_k:
        med_fx = float(np.median(Ks_all[:, 0, 0]))
        med_fy = float(np.median(Ks_all[:, 1, 1]))
        fx_full = med_fx * (w_full_shared / w_proc0)
        fy_full = med_fy * (h_full_shared / h_proc0)
        cx_full = w_full_shared / 2.0
        cy_full = h_full_shared / 2.0
        cameras.append((1, w_full_shared, h_full_shared, fx_full, fy_full, cx_full, cy_full))

    try:
        for idx, rec in enumerate(poses, 1):
            fname = rec["file"]
            c2w = np.array(rec["c2w"], dtype=np.float64)
            K = np.array(rec["K"], dtype=np.float64)
            w_proc = int(round(K[0, 2] * 2.0))
            h_proc = int(round(K[1, 2] * 2.0))

            if lock_k:
                w_full, h_full = w_full_shared, h_full_shared
                w_half, h_half = w_half_shared, h_half_shared
                cam_id = 1
            else:
                w_full = max(w_proc * 2, int(round(args.target_width / 2) * 2))
                h_full = max(h_proc * 2, int(round(w_full * h_proc / w_proc / 2) * 2))
                w_half, h_half = w_full // 2, h_full // 2
                cam_id = idx
                cameras.append((
                    cam_id, w_full, h_full,
                    K[0, 0] * (w_full / w_proc), K[1, 1] * (h_full / h_proc),
                    w_full / 2.0, h_full / 2.0,
                ))
            proc_sizes.add((w_half, h_half))

            R_w2c = c2w[:3, :3].T
            t_w2c = -R_w2c @ c2w[:3, 3]
            q_w2c = rotmat_to_qvec(R_w2c)
            images_bin.append((idx, q_w2c, t_w2c, cam_id, fname))

            if frames_archive is not None:
                raw_bytes = frames_archive.read("frames/" + fname)
                with Image.open(io.BytesIO(raw_bytes)) as src_im:
                    im_full = cover_resize_pil(src_im, w_full, h_full)
            else:
                im_full = cover_resize_pil(manifest_images[fname], w_full, h_full)

            im_half = im_full.resize((w_half, h_half), Image.Resampling.LANCZOS)
            im_full.save(os.path.join(images_full, fname), quality=93)
            im_half.save(os.path.join(images_half, fname), quality=92)
    finally:
        if frames_archive is not None:
            frames_archive.close()

    print(f"[2/4] wrote {len(images_bin)} aligned images (full {w_full_shared}x{h_full_shared}, half {sorted(proc_sizes)}, locked_K={lock_k}) + COLMAP binaries")
    write_cameras_bin(os.path.join(best_dir, "cameras.bin"), cameras)
    write_images_bin(os.path.join(best_dir, "images.bin"), images_bin)
    write_points3d_bin(os.path.join(best_dir, "points3D.bin"), xyz, rgb)

    for fn in ("cameras.bin", "images.bin", "points3D.bin"):
        shutil.copyfile(os.path.join(best_dir, fn), os.path.join(sparse_target, fn))

    print("[3/4] running build_collision_from_colmap.py (floor + metric scale + collision grid)...")
    subprocess.run([
        sys.executable,
        os.path.join(PIPELINE_DIR, "build_collision_from_colmap.py"),
        "--sparse", best_dir,
        "--out", world_dir,
        "--name", scene,
        "--camera-height", str(args.camera_height),
    ], check=True)

    scene_meta = {
        "scene": scene,
        "frames": len(images_bin),
        "points": int(len(xyz)),
        "photos": 0,
        "video": os.path.basename(args.lingbot_zip),
        "video_size": f"{w_full_shared}x{h_full_shared}",
        "source": f"lingbot-{run_info.get('version', 'v1')}",
        "created": datetime.now().isoformat(timespec="seconds"),
    }
    json.dump(scene_meta, open(os.path.join(stage_root, "scene.json"), "w"), indent=2)
    for sh in glob.glob(os.path.join(REMOTE_DIR, "*.sh")):
        shutil.copyfile(sh, os.path.join(scripts_target, os.path.basename(sh)))

    os.makedirs(os.path.join(WORKSPACE, "to_gpu"), exist_ok=True)
    out_zip = os.path.join(WORKSPACE, "to_gpu", f"{scene}_to_remote.zip")
    print(f"[4/4] packing Step 2 bundle: {out_zip}")
    pack_zip(out_zip, stage_root, f"{scene}_to_remote")
    print(f"DONE: {out_zip} ({os.path.getsize(out_zip) / 1e6:.1f} MB)")
    print(f"      Local run dir for STEP 3: {run_dir}")


if __name__ == "__main__":
    main()
