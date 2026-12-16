import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "pipeline"))
import build_collision_from_colmap as colmap_map
import build_collision_from_splat as splat_map

STEP_RISE, STEP_RUN, STAIRS_FROM, STAIRS_TO = 0.17, 0.3, 5.0, 9.0


def floor(x):
    return np.clip(np.floor((x - STAIRS_FROM) / STEP_RUN) + 1, 0, int((STAIRS_TO - STAIRS_FROM) / STEP_RUN)) * STEP_RISE * (x >= STAIRS_FROM)


def stairwell(spacing):
    gx, gz = np.meshgrid(np.arange(0, 12, spacing), np.arange(-1.4, 1.41, spacing))
    treads = np.column_stack([gx.ravel(), floor(gx.ravel()), gz.ravel()])
    wx, wh = np.meshgrid(np.arange(0, 12, spacing), np.arange(0, 2.6, spacing))
    walls = [np.column_stack([wx.ravel(), floor(wx.ravel()) + wh.ravel(), np.full(wx.size, side)]) for side in (-1.5, 1.5)]
    return np.concatenate([treads] + walls)


rng = np.random.default_rng(1)
xs = np.arange(0.2, 11.8, 0.04)
centres = np.column_stack([xs, floor(xs) + 1.4 + rng.normal(0, 0.02, xs.size), np.zeros(xs.size)])
R = np.tile(np.array([[1.0, 0, 0], [0, -1, 0], [0, 0, -1]]), (xs.size, 1, 1))
t = -np.einsum("nij,nj->ni", R, centres)
names = [f"frame_{i:05d}.jpg" for i in range(xs.size)]
points = stairwell(0.05)

colmap_map.read_images = lambda path: (names, R, t)
colmap_map.read_points = lambda path: (points, np.zeros((len(points), 3)), np.full(len(points), 0.5), np.full(len(points), 5))
splat_map.read_images = colmap_map.read_images

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tmp", "test_floor_levels")
os.makedirs(out, exist_ok=True)
sys.argv = ["x", "--sparse", out, "--out", out, "--name", "stairs"]
colmap_map.main()
grid = json.load(open(os.path.join(out, "stairs_collision.json")))
world = json.load(open(os.path.join(out, "world.json")))
assert abs(world["scale"] - 1) < 0.05, world["scale"]
heights = np.array(grid["floor"]) / 100
assert heights.max() - heights.min() > 2.0, (heights.min(), heights.max())


def cells(p):
    w = world["scale"] * (np.array(world["rotation"]) @ p.T).T + np.array(world["translation"])
    return np.floor((w[:, 2] - grid["originZ"]) / grid["cell"]).astype(int), np.floor((w[:, 0] - grid["originX"]) / grid["cell"]).astype(int), w


ix, iz = np.meshgrid(np.arange(0.5, 11.5, 0.1), np.arange(-0.8, 0.81, 0.1))
r, c, _ = cells(np.column_stack([ix.ravel(), np.zeros(ix.size), iz.ravel()]))
blocked = np.array([[ch == "1" for ch in row] for row in grid["blocked"]])
assert blocked[r, c].mean() < 0.02, blocked[r, c].mean()

splat = stairwell(0.03)
_, _, splat_world = cells(splat)
splat_map.read_ply_vertices = lambda path: {"x": splat_world[:, 0], "y": splat_world[:, 1], "z": splat_world[:, 2], "opacity": np.full(len(splat), 5.0), "f_dc_0": np.zeros(len(splat)), "f_dc_1": np.zeros(len(splat)), "f_dc_2": np.zeros(len(splat))}
final = os.path.join(out, "final.json")
sys.argv = ["x", "--ply", "x", "--world", os.path.join(out, "world.json"), "--sparse", out, "--grid", os.path.join(out, "stairs_collision.json"), "--out-grid", final]
splat_map.main()
result = json.load(open(final))
blocked = np.array([[ch == "1" for ch in row] for row in result["blocked"]])
assert blocked[r, c].mean() < 0.02, blocked[r, c].mean()
landing_r, landing_c = cells(np.array([[10.5, 0, 0], [2.0, 0, 0]]))[:2]
measured = np.array(result["floor"]) / 100
assert abs(measured[landing_r[0], landing_c[0]] - measured[landing_r[1], landing_c[1]]) > 2.0
print("stairwell: floor follows the stairs and the stairs stay walkable")
