import gzip
import json
import os
import struct
import sys
import tempfile

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "pipeline"))
from patch_floor import cell_centres, floor_splats, thin_cells, write_spark_patch

DTYPE = np.dtype([(n, "<f4") for n in ["x", "y", "z", "f_dc_0", "f_dc_1", "f_dc_2", "opacity", "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3"]])


def spz_positions(path):
    raw = gzip.decompress(open(path, "rb").read())
    _, _, n, _, frac, _, _ = struct.unpack("<IIIBBBB", raw[:16])
    b = np.frombuffer(raw, np.uint8, n * 9, 16).reshape(n, 3, 3).astype(np.int32)
    v = b[:, :, 0] | (b[:, :, 1] << 8) | (b[:, :, 2] << 16)
    v = np.where(v >= 1 << 23, v - (1 << 24), v)
    return v / float(1 << frac)


grid = {"cell": 0.1, "originX": -1.0, "originZ": 2.0, "blocked": ["101", "000"]}
coverage = np.array([[0.0, 0.9, 0.0], [0.2, 0.7, 0.4]])
cells = thin_cells(grid, coverage, 0.5)
assert cells.tolist() == [[1, 0], [1, 2]], cells

centres = cell_centres(cells, grid, 0.02)
assert np.allclose(centres, [[-0.95, 0.02, 2.15], [-0.75, 0.02, 2.15]]), centres

colours = np.array([[0.5, 0.5, 0.5], [1.0, 0.0, 0.25]])
splats = floor_splats(DTYPE, centres, colours, grid["cell"])
assert np.allclose(splats["y"], 0.01) and np.allclose(splats["f_dc_0"], [0.0, 0.5 / 0.28209479177387814], atol=1e-5)
assert np.allclose(1 / (1 + np.exp(-splats["opacity"])), 0.98, atol=1e-6) and np.all(splats["rot_0"] == 1)

angle, k, t = 0.7, 2.5, np.array([0.3, -1.0, 4.0])
rotation = np.array([[np.cos(angle), 0, np.sin(angle)], [0, 1, 0], [-np.sin(angle), 0, np.cos(angle)]])
matrix = np.eye(4)
matrix[:3, :3], matrix[:3, 3] = k * rotation, t
with tempfile.TemporaryDirectory() as assets:
    manifest = {"splat": "scene.qsplat", "spark": {"files": ["scene_sh3_1of1.spz"], "matrix": matrix.T.reshape(-1).tolist(), "sh": 3, "count": 100}}
    json.dump(manifest, open(os.path.join(assets, "manifest.json"), "w"))
    for _ in range(2):
        name = write_spark_patch(assets, splats)
    saved = json.load(open(os.path.join(assets, "manifest.json")))["spark"]
    assert saved["files"] == ["scene_sh3_1of1.spz", "scene_floor.spz"] and saved["count"] == 102, saved
    back = spz_positions(os.path.join(assets, name)) @ (k * rotation).T + t
    assert np.allclose(back, np.column_stack([splats["x"], splats["y"], splats["z"]]), atol=1e-3), back

print("patch_floor: all checks passed")
