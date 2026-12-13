"""Offline OWLv2 inference. Cache boxes separately so geometry can be checked on CPU."""
import hashlib
import json
import os
import time

import numpy as np
from PIL import Image

# Detection name, physical grouping radius in metres, alternative search terms.
TARGETS = {
    "TV": (0.62, ["television", "wall mounted TV screen"]),
    "Lift": (0.75, ["elevator doors", "metal lift doors"]),
    "Door": (0.62, ["door", "glass entrance door"]),
    "Poster": (0.4, ["wall poster", "framed poster"]),
    "Banner": (0.55, ["freestanding roll up banner", "advertising standee"]),
    "Fingerprint reader": (0.22, ["biometric attendance machine", "access control keypad"]),
    "Fire extinguisher": (0.35, ["fire extinguisher"]),
    "Water dispenser": (0.45, ["water cooler dispenser"]),
    "Exit sign": (0.32, ["emergency exit sign"]),
    "Reception": (0.85, ["reception counter"]),
    "Whiteboard": (0.7, ["whiteboard"]),
    "Projector": (0.35, ["ceiling mounted projector"]),
    "Washroom sign": (0.28, ["restroom sign"]),
    "Stairs": (0.9, ["staircase"]),
    "Notice board": (0.7, ["bulletin board"]),
}


def detect(images, model_dir, cache):
    import torch
    from transformers import Owlv2ForObjectDetection, Owlv2Processor
    from torchvision.ops import nms

    prompts = [(name, phrase) for name, (_, phrases) in TARGETS.items() for phrase in phrases]
    signature = hashlib.sha256(str((prompts, model_dir.resolve(),
                                    (model_dir / "model.safetensors").stat().st_mtime_ns)).encode()).hexdigest()
    folder = cache / signature
    folder.mkdir(parents=True, exist_ok=True)
    results = {}
    device = "cuda" if torch.cuda.is_available() else "cpu"
    dtype = torch.float16 if device == "cuda" else torch.float32
    model = None
    started = time.monotonic()
    for index, path in enumerate(images):
        key = (str(path.resolve()), path.stat().st_size, path.stat().st_mtime_ns)
        file = folder / (hashlib.sha256(str(key).encode()).hexdigest() + ".json")
        if file.exists():
            results[path.name] = json.loads(file.read_text())
            continue
        if model is None:
            processor = Owlv2Processor.from_pretrained(model_dir, local_files_only=True)
            model = Owlv2ForObjectDetection.from_pretrained(
                model_dir, local_files_only=True, torch_dtype=dtype).to(device).eval()
            print(f"Running on {device}, {dtype}", flush=True)
        with Image.open(path) as frame, torch.inference_mode():
            inputs = processor(text=[[phrase for _, phrase in prompts]], images=frame.convert("RGB"),
                               return_tensors="pt").to(device)
            inputs["pixel_values"] = inputs["pixel_values"].to(dtype)
            output = model(**inputs)
            scores, labels = output.logits[0].float().sigmoid().max(dim=-1)
            # The input is padded at bottom/right to the longest side before resizing.
            cx, cy, w, h = output.pred_boxes[0].float().unbind(-1)
            boxes = torch.stack((cx-w/2, cy-h/2, cx+w/2, cy+h/2), dim=1) * max(frame.size)
            boxes[:, 0::2].clamp_(0, frame.width)
            boxes[:, 1::2].clamp_(0, frame.height)
            valid = (scores >= 0.12) & ((boxes[:, 2:] - boxes[:, :2]).amin(dim=1) >= 16)
            boxes, scores, labels = boxes[valid], scores[valid], labels[valid]
            rows = []
            for i in nms(boxes, scores, 0.48)[:24].tolist():
                rows.append([prompts[int(labels[i])][0], round(float(scores[i]), 4),
                             *boxes[i].round().int().tolist()])
            results[path.name] = rows
            temp = file.with_suffix(f".{os.getpid()}.tmp")
            temp.write_text(json.dumps(rows))
            temp.replace(file)
        if index % 20 == 0 or index == len(images) - 1:
            print(f"{index+1}/{len(images)} frames in {time.monotonic()-started:.1f}s", flush=True)
    if model is not None and device == "cuda":
        print(f"Peak GPU allocation {torch.cuda.max_memory_allocated()/2**20:.0f} MiB")
    return results


def sample(run, count):
    folder = run / "bundle" / (run.name + "_to_remote") / "dataset" / "images"
    if not folder.is_dir():
        folder = run / "frames"
    files = sorted(p for p in folder.rglob("*") if p.suffix.lower() in {".jpg", ".jpeg", ".png"})
    if not files or count < 1:
        raise ValueError(f"Need images in {folder} and a positive frame count")
    return [files[i] for i in np.linspace(0, len(files)-1, min(count, len(files)), dtype=int)]

