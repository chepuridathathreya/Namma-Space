import argparse
import json
import re
import shutil
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
VIEWER = REPO / "src" / "viewer"


def build(venue, name, room):
    site = venue / name
    if site.exists():
        raise SystemExit(f"{site} already exists; move it aside before rebuilding")
    source = REPO / room["source"]
    shutil.copytree(VIEWER, site, ignore=shutil.ignore_patterns("assets"))
    (site / "assets").mkdir()
    for item in room["assets"]:
        path = source / item
        if path.is_dir():
            shutil.copytree(path, site / "assets" / item)
        elif path.exists():
            shutil.copy2(path, site / "assets" / item)
        else:
            print(f"   missing, skipped: {path}")
    manifest = json.loads((source / "manifest.json").read_text())
    manifest.update(room["extra"])
    (site / "assets" / "manifest.json").write_text(json.dumps(manifest, indent=1))
    page = site / "index.html"
    html = page.read_text(encoding="utf-8")
    html = html.replace("<title>NammaSpace Bedroom</title>", f"<title>NammaSpace {room['title']}</title>")
    html = html.replace('<span class="scene">Bedroom</span>', f'<span class="scene">{room["title"]}</span>')
    html = re.sub(r'<p class="sub">.*?</p>', '<p class="sub">Walk-through of a 3D Gaussian splat.</p>', html, flags=re.S)
    page.write_text(html, encoding="utf-8")
    size = sum(f.stat().st_size for f in site.rglob("*") if f.is_file()) / 1048576
    print(f"{name}: {site} ({size:.0f} MB)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Build a multi-room venue website from finished STEP 3 rooms, joined by doors")
    ap.add_argument("venue", help="venue folder holding venue.json, e.g. scenes/round3-venue")
    a = ap.parse_args()
    venue = Path(a.venue).resolve()
    spec = json.loads((venue / "venue.json").read_text(encoding="utf-8"))
    for room_name, room_spec in spec["rooms"].items():
        build(venue, room_name, room_spec)
    (venue / "index.html").write_text(f'<!DOCTYPE html><meta charset="utf-8"><title>{spec["title"]}</title><meta http-equiv="refresh" content="0; url={spec["entry"]}/"><a href="{spec["entry"]}/">Enter the venue</a>\n', encoding="utf-8")
    print("venue entry:", venue / "index.html")
