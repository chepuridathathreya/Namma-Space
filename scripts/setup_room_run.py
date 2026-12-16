import json
import os
import shutil
import sys
import zipfile

zip_path, world_folder = sys.argv[1], sys.argv[2]
runs = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "workspace", "runs")
with zipfile.ZipFile(zip_path) as archive:
    top = archive.namelist()[0].split("/")[0]
    scene = json.loads(archive.read(f"{top}/scene.json"))["scene"]
    run_dir = os.path.join(runs, scene)
    if os.path.exists(run_dir):
        sys.exit(f"{run_dir} already exists, not touching it")
    targets = {f"{top}/dataset/colmap/sparse/0/": os.path.join(run_dir, "colmap", "best"),
               f"{top}/{world_folder}/": os.path.join(run_dir, "world"),
               f"{top}/dataset/images/": os.path.join(run_dir, "frames")}
    counts = dict.fromkeys(targets.values(), 0)
    for name in archive.namelist():
        for prefix, target in targets.items():
            rest = name[len(prefix):]
            if name.startswith(prefix) and rest and "/" not in rest:
                os.makedirs(target, exist_ok=True)
                with archive.open(name) as source, open(os.path.join(target, rest), "wb") as out:
                    shutil.copyfileobj(source, out)
                counts[target] += 1
for target, count in counts.items():
    print(f"{count:5d} files -> {target}")
need = [os.path.join(run_dir, "world", "world.json"), os.path.join(run_dir, "world", f"{scene}_collision.json"),
        os.path.join(run_dir, "colmap", "best", "points3D.bin")]
missing = [p for p in need if not os.path.exists(p)]
print("STEP 3 inputs ready" if not missing else f"MISSING: {missing}")
