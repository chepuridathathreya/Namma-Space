"""Build a review queue from registered frames without changing accepted places."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import time

import numpy as np
from PIL import Image, ImageFilter, ImageStat
import pycolmap
from scipy import ndimage
from scipy.spatial import cKDTree

from poi_detect import TARGETS, detect, sample
from step4_tag_places import load_json, validate


def splat_tree(path):
    if not path.exists():
        return None
    with path.open("rb") as stream:
        fields = []
        for line in stream:
            if line.startswith(b"element vertex"):
                count = int(line.split()[-1])
            elif line.startswith(b"property float "):
                fields.append(line.split()[-1].decode())
            elif line.strip() == b"end_header":
                break
        vertices = np.fromfile(stream, dtype=[(key, "<f4") for key in fields], count=count)
    visible = vertices[vertices["opacity"] > 0]
    return cKDTree(np.column_stack([visible[key] for key in "xyz"]))


def surface(tree, origin, ray):
    if tree is None:
        return None
    samples = origin + np.arange(0.35, 14, 0.04)[:, None] * ray
    counts = tree.query_ball_point(samples, 0.075, return_length=True)
    hits = np.flatnonzero(counts >= 5)
    return samples[hits[0]] if len(hits) else None


def observe(run, paths, detections):
    model = pycolmap.Reconstruction(run / "colmap/best")
    images = {image.name: image for image in model.images.values()}
    # image.camera borrows native memory owned by Reconstruction. Verification
    # happens after the reconstruction is released, so retain independent cameras.
    cameras = {key: pycolmap.Camera(camera.todict()) for key, camera in model.cameras.items()}
    world = load_json(run / "world/world.json")
    rotation = np.array(world["rotation"])
    offset = np.array(world["translation"])
    scale = world["scale"]
    tree = splat_tree(run / "site_build" / (run.name + "_world.ply"))
    observations = []
    for path in paths:
        image = images.get(path.name)
        if image is None or not detections[path.name]:
            continue
        camera = cameras[image.camera_id]
        matrix = image.cam_from_world().matrix()
        axes = rotation @ matrix[:, :3].T
        origin = offset - scale * axes @ matrix[:, 3]
        tracks = [point for point in image.points2D if point.has_point3D()]
        pixels = np.array([p.xy for p in tracks]).reshape(-1, 2)
        with Image.open(path) as frame:
            ratio = np.array([camera.width, camera.height]) / frame.size
        for name, score, x1, y1, x2, y2 in detections[path.name]:
            if score < 0.26:
                continue
            centre = ratio * np.array([(x1+x2)/2, (y1+y2)/2])
            size = ratio * np.array([x2-x1, y2-y1])
            ray = axes @ np.r_[camera.cam_from_img(centre), 1.]
            ray /= np.linalg.norm(ray)
            inside = np.flatnonzero((np.abs((pixels-centre)/size) < 0.32).all(axis=1))
            anchor = None
            if len(inside) >= 4:
                # Pick the most supported depth band, then intersect it with the box centre ray.
                xyz = np.array([model.point3D(tracks[i].point3D_id).xyz for i in inside])
                depths = np.sort((xyz @ rotation.T * scale + offset - origin) @ ray)
                depths = depths[(depths > 0.3) & (depths < 16)]
                if len(depths) >= 4:
                    end = np.searchsorted(depths, depths + 0.24)
                    start = np.argmax(end - np.arange(len(depths)))
                    band = depths[start:end[start]]
                    if len(band) >= 4:
                        anchor = origin + ray * np.median(band)
            if anchor is None:
                anchor = surface(tree, origin, ray)
            if anchor is None or not 0.15 < anchor[1] < 3.3:
                continue
            observations.append(dict(name=name, score=score, point=anchor, path=path,
                                     box=(x1, y1, x2, y2), origin=origin, ray=ray,
                                     camera=camera, axes=axes, centre=centre, size=size))
    return observations


def verify(group, radius):
    # A triangulated centre can drift along nearly parallel rays. Constrain it to the measured surface.
    measured = np.median([hit["point"] for hit in group], axis=0)
    projectors = [np.eye(3) - np.outer(hit["ray"], hit["ray"]) for hit in group]
    rhs = sum(p @ hit["origin"] for p, hit in zip(projectors, group))
    point = np.linalg.solve(sum(projectors) + np.eye(3), rhs + measured)
    if np.linalg.norm(point - measured) > radius / 2:
        point = measured
    confirmed = []
    for hit in group:
        local = hit["axes"].T @ (point - hit["origin"])
        if local[2] <= 0:
            continue
        pixel = hit["camera"].img_from_cam(local)
        if pixel is not None and np.all(np.abs(pixel-hit["centre"]) <= 0.45 * hit["size"]):
            confirmed.append(hit)
    views = []
    for hit in sorted(confirmed, key=lambda h: -h["score"]):
        if all(np.linalg.norm(hit["origin"] - other["origin"]) >= 0.16 for other in views):
            views.append(hit)
    if len(views) >= 3:
        return point, views


def groups(observations):
    for name, (radius, _) in TARGETS.items():
        remaining = [hit for hit in observations if hit["name"] == name]
        while len(remaining) >= 3:
            xyz = np.array([hit["point"] for hit in remaining])
            tree = cKDTree(xyz)
            neighbours = tree.query_ball_tree(tree, radius)
            ids = set(max(neighbours, key=len))
            if len(ids) < 3:
                break
            cluster = [remaining[i] for i in sorted(ids)]
            remaining = [hit for i, hit in enumerate(remaining) if i not in ids]
            result = verify(cluster, radius)
            if not result:
                continue
            point, views = result
            # Signs, small electronics and ceiling fixtures are easily confused
            # with printed graphics. Require stronger evidence before review.
            threshold = {"TV": 0.45, "Fingerprint reader": 0.48, "Reception": 0.65,
                         "Projector": 0.55, "Washroom sign": 0.6, "Whiteboard": 0.5,
                         "Stairs": 0.5, "Lift": 0.4}.get(name, 0.38)
            median = np.median([view["score"] for view in views])
            minimum = {"Lift": 0.36, "Water dispenser": 0.5, "Banner": 0.37}.get(name, 0.32)
            if views[0]["score"] < threshold or median < minimum:
                continue
            if name in {"Door", "Lift"}:
                # A doorway must extend to the floor. Box corners are projected
                # at the estimated centre depth to reject small cabinet doors.
                heights = []
                for view in views:
                    camera = view["camera"]
                    depth = (view["axes"].T @ (point - view["origin"]))[2]
                    bottom = view["centre"] + [0, view["size"][1] / 2]
                    ray = np.r_[camera.cam_from_img(bottom), 1.]
                    heights.append((view["origin"] + depth * (view["axes"] @ ray))[1])
                if np.median(heights) > 0.45:
                    continue
            yield name, point, views


def standing_area(grid):
    walk = np.array([list(row) for row in grid["blocked"]]) == "0"
    regions, _ = ndimage.label(walk)
    origin = np.array([grid["originX"], grid["originZ"]])
    step = grid["cell"]
    start = np.array([grid["start"][axis] for axis in "xz"])
    col, row = np.floor((start-origin)/step).astype(int)
    region = regions[row, col]
    if not region:
        raise ValueError("Scene start is blocked")
    available = (np.argwhere(regions == region)[:, ::-1] + 0.5) * step + origin
    occupied = np.array([list(row) for row in grid["occupied"]]) == "1"

    def stand(point, views):
        target = point[[0, 2]]
        delta = available - target
        distance = np.linalg.norm(delta, axis=1)
        direction = np.median([hit["origin"][[0, 2]] for hit in views], axis=0) - target
        direction /= max(np.linalg.norm(direction), 1e-6)
        cost = abs(distance-1.45) - 0.6 * (delta @ direction) / np.maximum(distance, 0.01)
        for i in np.argsort(cost):
            if not 0.65 <= distance[i] <= 2.5:
                continue
            # Allow the object itself to occupy the final 30 cm.
            line = available[i] - np.arange(0, distance[i]-0.3, step/2)[:, None] * delta[i]/distance[i]
            x, z = np.floor((line-origin)/step).astype(int).T
            if np.any(x < 0) or np.any(z < 0) or np.any(x >= grid["cols"]) or np.any(z >= grid["rows"]):
                continue
            if not occupied[z, x].any():
                return dict(zip("xz", available[i].round(4).tolist()))
    return stand


def photograph(views, folder):
    best = -1
    for hit in views:
        with Image.open(hit["path"]) as image:
            crop = image.crop(hit["box"]).convert("RGB")
        area = crop.width * crop.height
        crop.thumbnail((400, 320))
        sharpness = ImageStat.Stat(crop.convert("L").filter(ImageFilter.FIND_EDGES)).stddev[0]
        quality = hit["score"] * np.log1p(area) * np.sqrt(sharpness)
        if quality > best:
            best, photo = quality, crop
    filename = hashlib.sha256(photo.tobytes()).hexdigest()[:20] + ".jpg"
    photo.save(folder / filename, quality=90)
    return "poi_photos/" + filename


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", type=Path, required=True)
    parser.add_argument("--site", type=Path, required=True)
    parser.add_argument("--frames", type=int, default=300)
    parser.add_argument("--model", type=Path, default=Path("C:/namma_poi/owl"))
    parser.add_argument("--cache", type=Path, default=Path("C:/namma_poi/cache"))
    args = parser.parse_args()
    started = time.monotonic()
    assets = args.site / "assets"
    manifest = load_json(assets / "manifest.json")
    if manifest["grid"] != args.run.name + "_collision.json":
        raise ValueError("Run and site have different scene identifiers")
    grid = load_json(assets / manifest["grid"])
    stand = standing_area(grid)
    paths = sample(args.run, args.frames)
    boxes = detect(paths, args.model, args.cache)
    hits = observe(args.run, paths, boxes)
    print(f"{len(hits)} anchored boxes", flush=True)
    photos = assets / "poi_photos"
    photos.mkdir(exist_ok=True)
    places = []
    accepted = []
    existing = assets / (manifest.get("pois") or "pois.json")
    tagged = load_json(existing)["pois"] if existing.exists() else []
    used_names = {item["name"].casefold() for item in tagged}
    candidates = sorted(groups(hits), key=lambda group: -group[2][0]["score"])
    for name, point, views in candidates:
        if any(np.linalg.norm(point - pos) < (TARGETS[name][0] if label == name else 0.45)
               for label, pos in accepted):
            continue
        spot = stand(point, views)
        if spot is None:
            continue
        accepted.append((name, point))
        photo = photograph(views, photos)
        number = 1
        while f"{name} {number}".casefold() in used_names:
            number += 1
        used_names.add(f"{name} {number}".casefold())
        places.append(dict(id="auto_" + Path(photo).stem, name=f"{name} {number}",
                           category=name.lower(), aliases=TARGETS[name][1], photo=photo,
                           description=f"{name} identified from multiple camera views",
                           views=len(views), confidence=round(float(np.median([v["score"] for v in views])), 3),
                           stand=spot, **dict(zip("xyz", point.round(3).tolist()))))
    data = {"version": 1, "frames": len(paths), "pois": places}
    errors, warnings = validate(data, grid)
    if errors or warnings:
        raise ValueError(errors + warnings)
    temp = assets / f".suggestions-{os.getpid()}.tmp"
    temp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    temp.replace(assets / "pois_suggested.json")
    print(f"{len(places)} review candidates in {time.monotonic()-started:.1f}s")


if __name__ == "__main__":
    main()

