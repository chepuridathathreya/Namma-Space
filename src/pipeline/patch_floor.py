import argparse
import json
import os
import shutil
import struct
import sys

import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial.transform import Rotation

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from compress_to_qsplat import vertex_to_qsplat
from export_spark import encode_spz
from finish_scene import read_ply_vertices
from polish_splat import Fields, find_floor_y

SH_C0 = 0.28209479177387814
PARAMS = {0: 3, 1: 4, 2: 4, 3: 5, 4: 8, 5: 8}


def read_cameras(path):
    cameras = {}
    with open(path, "rb") as f:
        for _ in range(struct.unpack("<Q", f.read(8))[0]):
            cam_id, model, width, height = struct.unpack("<iiQQ", f.read(24))
            params = struct.unpack(f"<{PARAMS[model]}d", f.read(8 * PARAMS[model]))
            fx, fy = (params[0], params[0]) if model in (0, 2, 3) else (params[0], params[1])
            cx, cy = (params[1], params[2]) if model in (0, 2, 3) else (params[2], params[3])
            cameras[cam_id] = (width, height, fx, fy, cx, cy)
    return cameras


def read_poses(path):
    poses = []
    with open(path, "rb") as f:
        for _ in range(struct.unpack("<Q", f.read(8))[0]):
            _, qw, qx, qy, qz, tx, ty, tz, cam_id = struct.unpack("<i7di", f.read(64))
            name = b""
            while (ch := f.read(1)) != b"\x00":
                name += ch
            f.seek(struct.unpack("<Q", f.read(8))[0] * 24, 1)
            w, x, y, z = np.array([qw, qx, qy, qz]) / np.linalg.norm([qw, qx, qy, qz])
            rotation = np.array([
                [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
                [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
                [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
            ])
            poses.append((name.decode(), rotation, np.array([tx, ty, tz]), cam_id))
    return sorted(poses)


def floor_coverage(data, floor_y, grid, band=0.15, reach=8):
    cell, ox, oz = grid["cell"], grid["originX"], grid["originZ"]
    rows, cols = len(grid["blocked"]), len(grid["blocked"][0])
    near = np.abs(data["y"] - floor_y) < band
    alpha = 1.0 / (1.0 + np.exp(-data["opacity"][near].astype(np.float64)))
    sizes = np.exp(np.column_stack([data["scale_0"], data["scale_1"], data["scale_2"]])[near].astype(np.float64))
    radius = np.maximum(np.sqrt(np.sort(sizes, 1)[:, 1:].prod(1)) / cell, 0.3)
    fx, fz = (data["x"][near] - ox) / cell, (data["z"][near] - oz) / cell
    log_clear = np.zeros((rows, cols))
    for dc in range(-reach, reach + 1):
        for dr in range(-reach, reach + 1):
            weight = alpha * np.exp(-0.5 * (dc * dc + dr * dr) / radius ** 2)
            c, r = np.floor(fx).astype(int) + dc, np.floor(fz).astype(int) + dr
            ok = (c >= 0) & (c < cols) & (r >= 0) & (r < rows) & (weight > 0.01)
            np.add.at(log_clear, (r[ok], c[ok]), np.log(np.clip(1 - 0.99 * weight[ok], 1e-6, 1)))
    return 1 - np.exp(log_clear)


def thin_cells(grid, coverage, threshold):
    walkable = np.array([[ch == "0" for ch in row] for row in grid["blocked"]])
    return np.argwhere(walkable & (coverage < threshold))


def cell_centres(cells, grid, floor_y):
    cell = grid["cell"]
    x = grid["originX"] + (cells[:, 1] + 0.5) * cell
    z = grid["originZ"] + (cells[:, 0] + 0.5) * cell
    return np.column_stack([x, np.full(len(cells), floor_y), z])


def sample_colours(points_world, world, poses, cameras, frames_dir, views=9, max_distance=6.0, step=3):
    scale, rot, trans = world["scale"], np.array(world["rotation"]), np.array(world["translation"])
    points = (points_world - trans) @ rot / scale
    samples = [[] for _ in points]
    used = 0
    for name, rotation, translation, cam_id in poses[::step]:
        path = os.path.join(frames_dir, name)
        if not os.path.isfile(path):
            continue
        width, height, fx, fy, cx, cy = cameras[cam_id]
        cam = points @ rotation.T + translation
        distance = np.linalg.norm(cam, axis=1) * scale
        u = fx * cam[:, 0] / np.maximum(cam[:, 2], 1e-6) + cx
        v = fy * cam[:, 1] / np.maximum(cam[:, 2], 1e-6) + cy
        seen = (cam[:, 2] > 0.1) & (distance < max_distance) & (u >= 0) & (u < width) & (v >= height * 0.35) & (v < height)
        if not seen.any():
            continue
        image = Image.open(path)
        image.draft("RGB", (width // 4, height // 4))
        pixels = np.asarray(image.convert("RGB"), dtype=np.float64) / 255.0
        sx, sy = pixels.shape[1] / width, pixels.shape[0] / height
        for i in np.nonzero(seen)[0]:
            samples[i].append((distance[i], pixels[min(int(v[i] * sy), pixels.shape[0] - 1), min(int(u[i] * sx), pixels.shape[1] - 1)]))
        used += 1
    colours = np.full((len(points), 3), np.nan)
    for i, found in enumerate(samples):
        if found:
            found.sort(key=lambda item: item[0])
            colours[i] = np.median([rgb for _, rgb in found[:views]], axis=0)
    return colours, used


def smooth_colours(cells, colours, grid):
    rows, cols = len(grid["blocked"]), len(grid["blocked"][0])
    known = ~np.isnan(colours[:, 0])
    fallback = np.median(colours[known], axis=0) if known.any() else np.array([0.45, 0.43, 0.40])
    out = np.empty_like(colours)
    for channel in range(3):
        image = np.full((rows, cols), np.nan)
        image[cells[:, 0], cells[:, 1]] = colours[:, channel]
        mask = ~np.isnan(image)
        filled = ndimage.uniform_filter(np.where(mask, image, 0.0), size=5)
        count = ndimage.uniform_filter(mask.astype(float), size=5)
        value = np.where(count > 1e-6, filled / np.maximum(count, 1e-6), fallback[channel])
        out[:, channel] = value[cells[:, 0], cells[:, 1]]
    return out, int((~known).sum())


def floor_splats(dtype, centres, colours, cell, opacity=0.98):
    splats = np.zeros(len(centres), dtype=dtype)
    splats["x"], splats["y"], splats["z"] = centres[:, 0], centres[:, 1] - 0.01, centres[:, 2]
    for channel in range(3):
        splats[f"f_dc_{channel}"] = (colours[:, channel] - 0.5) / SH_C0
    splats["opacity"] = np.log(opacity / (1 - opacity))
    splats["scale_0"] = splats["scale_2"] = np.log(cell * 1.0)
    splats["scale_1"] = np.log(0.004)
    splats["rot_0"] = 1.0
    return splats


def write_spark_patch(assets, splats):
    manifest_path = os.path.join(assets, "manifest.json")
    manifest = json.load(open(manifest_path))
    spark = manifest.get("spark")
    if not spark:
        return None
    name = os.path.splitext(manifest["splat"])[0] + "_floor.spz"
    files = [f for f in spark["files"] if not f.endswith("_floor.spz")]
    matrix = np.array(spark["matrix"]).reshape(4, 4).T
    k = np.cbrt(np.linalg.det(matrix[:3, :3]))
    rotation = matrix[:3, :3] / k
    pos = (np.column_stack([splats["x"], splats["y"], splats["z"]]) - matrix[:3, 3]) @ rotation / k
    quats = np.tile(np.roll(Rotation.from_matrix(rotation.T).as_quat(), 1), (len(splats), 1))
    logscale = np.column_stack([splats["scale_0"], splats["scale_1"], splats["scale_2"]]) - np.log(k)
    dc = np.column_stack([splats["f_dc_0"], splats["f_dc_1"], splats["f_dc_2"]])
    blob = encode_spz(pos, splats["opacity"], dc, logscale, quats, np.zeros((len(splats), 15, 3)), spark["sh"], 16)
    open(os.path.join(assets, name), "wb").write(blob)
    old = spark.get("floorPatch", 0) if len(files) < len(spark["files"]) else 0
    spark["files"] = files + [name]
    spark["count"] = int(spark["count"] - old + len(splats))
    spark["floorPatch"] = len(splats)
    json.dump(manifest, open(manifest_path, "w"))
    return name


def main():
    parser = argparse.ArgumentParser(description="Fill thin, see-through floor in walkable cells with flat splats coloured from the video frames")
    parser.add_argument("--ply", required=True, help="the polished world PLY (viewer world frame); it is read, never rewritten")
    parser.add_argument("--grid", required=True, help="the collision grid json")
    parser.add_argument("--sparse", required=True, help="COLMAP model folder (cameras.bin, images.bin)")
    parser.add_argument("--world", required=True, help="world.json (COLMAP to viewer world)")
    parser.add_argument("--frames", required=True, help="folder with the frames COLMAP used")
    parser.add_argument("--assets", required=True, help="the site's assets folder")
    parser.add_argument("--out-qsplat", nargs="+", required=True)
    parser.add_argument("--threshold", type=float, default=0.5, help="cells covered less than this get a patch")
    args = parser.parse_args()

    data = read_ply_vertices(args.ply)
    grid = json.load(open(args.grid))
    opacity = 1.0 / (1.0 + np.exp(-data["opacity"].astype(np.float64)))
    floor_y = find_floor_y(data["y"], opacity)
    coverage = floor_coverage(data, floor_y, grid)
    cells = thin_cells(grid, coverage, args.threshold)
    walkable = sum(row.count("0") for row in grid["blocked"])
    print(f"   floor at y = {floor_y:+.3f} m; {len(cells):,} of {walkable:,} walkable cells ({100 * len(cells) / max(walkable, 1):.0f}%) are covered less than {args.threshold:.0%}")
    if len(cells) == 0:
        print("   nothing to patch")
        return
    centres = cell_centres(cells, grid, floor_y)
    colours, used = sample_colours(centres, json.load(open(args.world)), read_poses(os.path.join(args.sparse, "images.bin")), read_cameras(os.path.join(args.sparse, "cameras.bin")), args.frames)
    colours, guessed = smooth_colours(cells, colours, grid)
    print(f"   coloured from {used} frames; {guessed:,} cells were never seen up close and took their neighbours' colour")
    patch = floor_splats(data.dtype, centres, colours, grid["cell"])
    vertex_to_qsplat(Fields(np.concatenate([data, patch])), args.out_qsplat[0], max_gaussians=len(data) + len(patch) + 1)
    for extra in args.out_qsplat[1:]:
        shutil.copyfile(args.out_qsplat[0], extra)
    spz = write_spark_patch(args.assets, patch)
    print(f"   added {len(patch):,} floor splats to the .qsplat" + (f" and {spz}" if spz else ""))


if __name__ == "__main__":
    main()
