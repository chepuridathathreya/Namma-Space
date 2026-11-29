"""Pack a compact (~10-25 MB) LingBot-Map test zip from a large video + extra photos.

Resizes and selects sharp frames locally on the laptop so Colab/Kaggle uploads
take seconds instead of uploading multi-gigabyte 4K videos.
"""

import argparse
import json
import os
import re
import sys
import tempfile
import zipfile

from PIL import Image, ImageOps

SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPTS_DIR, "..", ".."))
PIPELINE_DIR = os.path.join(REPO_ROOT, "src", "pipeline")
sys.path.insert(0, PIPELINE_DIR)
sys.path.insert(0, SCRIPTS_DIR)

from select_sharp_frames import select_frames  # noqa: E402
from step1_prepare import find_tool, probe_video  # noqa: E402

VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".avi", ".m4v"}
IMAGE_EXTS = {".jpg", ".jpeg", ".png"}


def natural_key(text):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", text)]


def find_default_inputs():
    """Find a video and optional photo folder automatically when flags are omitted."""
    video_candidates = []
    for search_dir in (
        os.path.join(REPO_ROOT, "workspace", "video"),
        os.path.join(REPO_ROOT, "scenes", "hallway-bedroom-4k", "data", "video"),
    ):
        if os.path.isdir(search_dir):
            for name in sorted(os.listdir(search_dir)):
                if os.path.splitext(name)[1].lower() in VIDEO_EXTS:
                    video_candidates.append(os.path.join(search_dir, name))

    photo_dir = None
    for candidate in (
        os.path.join(REPO_ROOT, "workspace", "photos"),
        os.path.join(REPO_ROOT, "scenes", "hallway-bedroom-4k", "data", "extra_photos"),
        os.path.join(REPO_ROOT, "scenes", "hallway-bedroom-4k", "data", "photos"),
        os.path.join(REPO_ROOT, "scenes", "hallway-bedroom-4k", "data"),
    ):
        if os.path.isdir(candidate):
            has_img = any(
                os.path.splitext(f)[1].lower() in IMAGE_EXTS for f in os.listdir(candidate)
            )
            if has_img:
                photo_dir = candidate
                break

    video = max(video_candidates, key=os.path.getsize) if video_candidates else None
    return video, photo_dir


def collect_extra_images(photos_dir):
    if not photos_dir or not os.path.isdir(photos_dir):
        return []
    files = [
        os.path.join(photos_dir, f)
        for f in os.listdir(photos_dir)
        if os.path.splitext(f)[1].lower() in IMAGE_EXTS
    ]
    return sorted(files, key=lambda p: natural_key(os.path.basename(p)))


def resize_and_save_jpg(src_path, dst_path, max_width, jpeg_quality):
    with Image.open(src_path) as raw:
        im = ImageOps.exif_transpose(raw).convert("RGB")
    w, h = im.size
    if w > max_width:
        new_h = max(16, int(round(h * max_width / w / 2) * 2))
        im = im.resize((max_width, new_h), Image.Resampling.LANCZOS)
    im.save(dst_path, format="JPEG", quality=jpeg_quality, optimize=True)


def pack_lingbot_bundle(
    video_path,
    photos_dir,
    output_zip,
    *,
    max_video_frames=200,
    max_extra_photos=50,
    max_width=768,
    jpeg_quality=88,
):
    ffmpeg = find_tool("ffmpeg", [r"%LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg*\*\bin\ffmpeg.exe"])
    ffprobe = find_tool("ffprobe", [r"%LOCALAPPDATA%\Microsoft\WinGet\Packages\Gyan.FFmpeg*\*\bin\ffprobe.exe"])

    os.makedirs(os.path.dirname(os.path.abspath(output_zip)), exist_ok=True)
    extra_paths = collect_extra_images(photos_dir)
    if max_extra_photos is not None and len(extra_paths) > max_extra_photos:
        idx = [int(i * (len(extra_paths) - 1) / max(1, max_extra_photos - 1)) for i in range(max_extra_photos)]
        extra_paths = [extra_paths[i] for i in idx]

    manifest = []
    with tempfile.TemporaryDirectory(prefix="lingbot_pack_") as tmp:
        packed_dir = os.path.join(tmp, "frames")
        os.makedirs(packed_dir, exist_ok=True)

        if video_path:
            info = probe_video(ffprobe, video_path)
            duration_s = max(1.0, float(info["duration_s"]))
            window_s = max(0.35, duration_s / max(40, max_video_frames))
            print(f"Video: {os.path.basename(video_path)} ({info['width']}x{info['height']}, {duration_s:.1f}s)")
            vid_out = os.path.join(tmp, "vid_frames")
            os.makedirs(vid_out, exist_ok=True)
            select_frames(
                ffmpeg,
                video_path,
                vid_out,
                info["width"],
                info["height"],
                info["fps"],
                window_seconds=window_s,
                max_width=max_width,
                quality=4,
            )
            picked = sorted(
                [os.path.join(vid_out, f) for f in os.listdir(vid_out) if f.endswith(".jpg")],
                key=lambda p: natural_key(os.path.basename(p)),
            )
            if len(picked) > max_video_frames:
                # Keep first 8 continuous prefix frames, sample the rest evenly
                tail = picked[8:]
                need = max_video_frames - 8
                sampled = [tail[int(i * (len(tail) - 1) / max(1, need - 1))] for i in range(need)]
                picked = picked[:8] + sampled

            for src in picked:
                name = f"{len(manifest):06d}.jpg"
                resize_and_save_jpg(src, os.path.join(packed_dir, name), max_width, jpeg_quality)
                manifest.append({"frame": len(manifest), "file": name, "source": f"video:{os.path.basename(video_path)}/{os.path.basename(src)}"})

        if extra_paths:
            print(f"Adding {len(extra_paths)} extra photo(s) at up to {max_width}px wide...")
            for src in extra_paths:
                name = f"{len(manifest):06d}.jpg"
                resize_and_save_jpg(src, os.path.join(packed_dir, name), max_width, jpeg_quality)
                manifest.append({"frame": len(manifest), "file": name, "source": f"photo:{os.path.basename(src)}"})

        assert len(manifest) >= 10, f"Need at least 10 frames (got {len(manifest)})"

        meta = {
            "format": "namma-lingbot-test-v1",
            "frame_count": len(manifest),
            "max_width": max_width,
            "frames": manifest,
        }
        manifest_path = os.path.join(tmp, "lingbot_manifest.json")
        with open(manifest_path, "w", encoding="utf-8") as f:
            json.dump(meta, f, indent=2)

        with zipfile.ZipFile(output_zip, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as ar:
            ar.write(manifest_path, "lingbot_manifest.json")
            for item in manifest:
                ar.write(os.path.join(packed_dir, item["file"]), "frames/" + item["file"])

    size_mb = os.path.getsize(output_zip) / (1024 * 1024)
    print(f"Created {output_zip} ({len(manifest)} frames, {size_mb:.1f} MB)")
    return output_zip, len(manifest), size_mb


def main():
    default_video, default_photos = find_default_inputs()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video", default=default_video, help="Path to input video (auto-detected if omitted)")
    parser.add_argument("--photos", default=default_photos, help="Folder of extra photos (optional)")
    parser.add_argument("--no-photos", action="store_true", help="Ignore extra photos")
    parser.add_argument("--max-video-frames", type=int, default=200)
    parser.add_argument("--max-extra-photos", type=int, default=50)
    parser.add_argument("--max-width", type=int, default=768)
    parser.add_argument("--quality", type=int, default=88)
    parser.add_argument("--output", default=None, help="Output zip path (must end with _lingbot_test.zip)")
    args = parser.parse_args()

    photos_dir = None if args.no_photos else args.photos
    if not args.video and not photos_dir:
        raise SystemExit("No video or photo folder found. Pass --video <file> and/or --photos <dir>.")

    stem = os.path.splitext(os.path.basename(args.video))[0].lower() if args.video else "photos"
    out_zip = args.output or os.path.join(REPO_ROOT, "workspace", "to_gpu", f"{stem}_lingbot_test.zip")
    pack_lingbot_bundle(
        args.video,
        photos_dir,
        out_zip,
        max_video_frames=args.max_video_frames,
        max_extra_photos=args.max_extra_photos,
        max_width=args.max_width,
        jpeg_quality=args.quality,
    )


if __name__ == "__main__":
    main()
