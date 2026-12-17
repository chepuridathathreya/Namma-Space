import argparse
import http.server
import json
import math
import os
import subprocess
import sys
import threading
import time
import urllib.parse
from pathlib import Path

import numpy as np

SCRIPTS_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPTS_DIR, "..", ".."))
RUNS = os.path.join(REPO_ROOT, "workspace", "runs")
PHONE_FRAMES = os.path.join(REPO_ROOT, "workspace", "phone_frames")
sys.path.insert(0, SCRIPTS_DIR)
from pipeline_common import Stages, StopPipeline

LOCAL = "superpoint_aachen"
GLOBAL = "netvlad"
MATCHER = "superpoint+lightglue"
BUILD_PAIRS = 20
QUERY_NEIGHBOURS = 8
MIN_INLIERS = 50
MAX_PIXEL_ERROR = 12.0
MAX_BODY_BYTES = 8_000_000
PAGES = {
    "round3_auditorium": "https://namma-space.pages.dev/venue/ar/auditorium/",
    "round3_lobby": "https://namma-space.pages.dev/venue/ar/lobby/",
}


def newest_run():
    runs = [p for p in Path(RUNS).iterdir() if (p / "colmap" / "best" / "images.bin").is_file() and (p / "world" / "world.json").is_file()] if os.path.isdir(RUNS) else []
    if not runs:
        raise StopPipeline(f"no finished run in {RUNS} (need colmap/best and world/world.json)")
    return max(runs, key=lambda p: p.stat().st_mtime)


def build_map(frames, sparse, out):
    import pycolmap
    from hloc import extract_features, match_features, pairs_from_covisibility, triangulation

    reference = pycolmap.Reconstruction(sparse)
    missing = [image for image in reference.images.values() if not (frames / image.name).is_file()]
    names = sorted(image.name for image in reference.images.values() if (frames / image.name).is_file())
    if not names:
        raise StopPipeline(f"none of the images of the COLMAP model are in {frames}")
    out.mkdir(parents=True, exist_ok=True)
    if missing:
        print(f"   WARNING: {len(missing)} of {len(missing) + len(names)} images are not in {frames}; the AR map uses the {len(names)} that are")
        for image in missing:
            reference.deregister_frame(image.frame_id)
        sparse = out / "reference"
        sparse.mkdir(exist_ok=True)
        reference.write_binary(sparse)
    local = extract_features.main(extract_features.confs[LOCAL], frames, out, image_list=names)
    extract_features.main(extract_features.confs[GLOBAL], frames, out, image_list=names)
    pairs = out / "pairs.txt"
    pairs_from_covisibility.main(sparse, pairs, num_matched=BUILD_PAIRS)
    matches = match_features.main(match_features.confs[MATCHER], pairs, extract_features.confs[LOCAL]["output"], out)
    model = triangulation.main(out / "sfm", sparse, frames, pairs, local, matches, estimate_two_view_geometries=True)
    print(f"   AR map: {model.num_reg_images()} images, {model.num_points3D()} points")


def prepare(image, conf):
    import cv2
    import torch

    height, width = image.shape[:2]
    if conf.get("grayscale"):
        image = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)
    limit = conf.get("resize_max")
    if limit and max(width, height) > limit:
        factor = limit / max(width, height)
        image = cv2.resize(image, (round(width * factor), round(height * factor)), interpolation=cv2.INTER_AREA)
    array = image.astype(np.float32) / 255.0
    array = array[None] if array.ndim == 2 else array.transpose(2, 0, 1)
    return torch.from_numpy(array)[None], width / image.shape[1], height / image.shape[0]


class Locator:
    def __init__(self, out, world):
        import h5py
        import pycolmap
        import torch
        from hloc import extract_features, extractors, match_features, matchers
        from hloc.utils.base_model import dynamic_load

        self.torch = torch
        self.pycolmap = pycolmap
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        self.local_conf = extract_features.confs[LOCAL]
        self.global_conf = extract_features.confs[GLOBAL]
        matcher_conf = match_features.confs[MATCHER]

        def load(group, conf):
            return dynamic_load(group, conf["model"]["name"])(conf["model"]).eval().to(self.device)

        self.local = load(extractors, self.local_conf)
        self.glob = load(extractors, self.global_conf)
        self.matcher = load(matchers, matcher_conf)
        self.model = pycolmap.Reconstruction(out / "sfm")
        self.images = {image.name: image for image in self.model.images.values()}
        self.features = h5py.File(out / (self.local_conf["output"] + ".h5"), "r")
        with h5py.File(out / (self.global_conf["output"] + ".h5"), "r") as stored:
            self.names = sorted(self.images)
            self.descriptors = np.stack([stored[name]["global_descriptor"][()] for name in self.names]).astype(np.float32)
        self.scale = world["scale"]
        self.rotation = np.array(world["rotation"])
        self.translation = np.array(world["translation"])
        self.lock = threading.Lock()

    def reference(self, name):
        group = self.features[name]
        data = {key + "1": self.torch.from_numpy(value[()]).float()[None].to(self.device) for key, value in group.items()}
        data["image1"] = self.torch.empty((1, 1) + tuple(group["image_size"])[::-1])
        return data

    def matches(self, image):
        torch = self.torch
        with torch.no_grad():
            tensor, _, _ = prepare(image, self.global_conf["preprocessing"])
            wanted = self.glob({"image": tensor.to(self.device)})["global_descriptor"][0].cpu().numpy()
            nearest = [self.names[i] for i in np.argsort(self.descriptors @ wanted)[-QUERY_NEIGHBOURS:]]
            tensor, scale_x, scale_y = prepare(image, self.local_conf["preprocessing"])
            found = self.local({"image": tensor.to(self.device)})
            keypoints = (found["keypoints"][0].cpu().numpy() + 0.5) * [scale_x, scale_y] - 0.5
            if len(keypoints) < MIN_INLIERS:
                return np.zeros((0, 2)), np.zeros((0, 3))
            query = {key + "0": value[0][None].float() for key, value in found.items()}
            query["keypoints0"] = torch.from_numpy(keypoints).float()[None].to(self.device)
            query["image0"] = torch.empty((1, 1, image.shape[0], image.shape[1]))
            points2d, points3d = [], []
            for name in nearest:
                pairs = self.matcher({**query, **self.reference(name)})["matches0"][0].cpu().numpy()
                seen = self.images[name].points2D
                for index in np.flatnonzero(pairs >= 0):
                    point = seen[int(pairs[index])]
                    if point.has_point3D():
                        points2d.append(keypoints[index] + 0.5)
                        points3d.append(self.model.points3D[point.point3D_id].xyz)
        return np.array(points2d), np.array(points3d)

    def similarity(self, image):
        with self.lock, self.torch.no_grad():
            tensor, _, _ = prepare(image, self.global_conf["preprocessing"])
            wanted = self.glob({"image": tensor.to(self.device)})["global_descriptor"][0].cpu().numpy()
        return float(np.sort(self.descriptors @ wanted)[-QUERY_NEIGHBOURS:].mean())

    def locate(self, jpeg, fx, fy, cx, cy):
        import cv2

        decoded = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
        if decoded is None:
            raise ValueError("not an image")
        image = cv2.cvtColor(decoded, cv2.COLOR_BGR2RGB)
        with self.lock:
            points2d, points3d = self.matches(image)
        if len(points2d) < MIN_INLIERS:
            return {"ok": False, "inliers": 0}
        camera = self.pycolmap.Camera(model="PINHOLE", width=image.shape[1], height=image.shape[0], params=[fx, fy, cx, cy])
        answer = self.pycolmap.estimate_and_refine_absolute_pose(points2d, points3d, camera, {"ransac": {"max_error": MAX_PIXEL_ERROR}})
        if answer is None or answer["num_inliers"] < MIN_INLIERS:
            return {"ok": False, "inliers": int(answer["num_inliers"]) if answer else 0}
        pose = answer["cam_from_world"]
        to_colmap = pose.rotation.matrix().T
        centre = self.scale * self.rotation @ (-to_colmap @ pose.translation) + self.translation
        axes = self.rotation @ to_colmap @ np.diag([1.0, -1.0, -1.0])
        return {
            "ok": True, "inliers": int(answer["num_inliers"]),
            "x": float(centre[0]), "y": float(centre[1]), "z": float(centre[2]),
            "axes": [[float(axes[0, i]), float(axes[2, i])] for i in range(3)],
        }


class Rooms:
    def __init__(self, locators):
        self.locators = locators
        first = next(iter(locators.values()))
        self.device = first.device
        self.names = [name for locator in locators.values() for name in locator.names]

    def locate(self, jpeg, fx, fy, cx, cy):
        import cv2

        decoded = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
        if decoded is None:
            raise ValueError("not an image")
        image = cv2.cvtColor(decoded, cv2.COLOR_BGR2RGB)
        order = sorted(self.locators, key=lambda name: self.locators[name].similarity(image), reverse=True)
        best = None
        for room in order:
            answer = self.locators[room].locate(jpeg, fx, fy, cx, cy)
            answer["room"] = room
            if answer["ok"]:
                return answer
            if best is None or answer["inliers"] > best["inliers"]:
                best = answer
        return best


def positive(query, key):
    value = float(query[key][0])
    if not (math.isfinite(value) and 0 < value < 100000):
        raise ValueError(key)
    return value


def make_handler(locator, log):
    class Handler(http.server.BaseHTTPRequestHandler):
        def reply(self, code, body):
            if code != 200 or self.command != "POST":
                log.write(f"{time.strftime('%H:%M:%S')}  {self.command} {self.path[:60]}  -> {code} {body.get('error', '')}  origin {self.headers.get('Origin')}\n")
                log.flush()
            data = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Access-Control-Max-Age", "600")
            self.end_headers()
            self.wfile.write(data)

        def body(self):
            if "chunked" not in self.headers.get("Transfer-Encoding", "").lower():
                size = int(self.headers.get("Content-Length", ""))
                if not 0 < size <= MAX_BODY_BYTES:
                    raise OverflowError
                return self.rfile.read(size)
            data = b""
            while True:
                size = int(self.rfile.readline().split(b";")[0].strip(), 16)
                if len(data) + size > MAX_BODY_BYTES:
                    raise OverflowError
                data += self.rfile.read(size)
                self.rfile.readline()
                if size == 0:
                    return data

        def do_OPTIONS(self):
            self.reply(200, {})

        def do_GET(self):
            self.reply(200, {"ok": True, "images": len(locator.names)})

        def do_POST(self):
            url = urllib.parse.urlparse(self.path)
            if url.path != "/locate":
                return self.reply(404, {"error": "unknown path"})
            try:
                query = urllib.parse.parse_qs(url.query)
                lens = [positive(query, key) for key in ("fx", "fy", "cx", "cy")]
                image = self.body()
            except (ValueError, KeyError, IndexError):
                return self.reply(400, {"error": "need an image body and fx, fy, cx, cy"})
            except OverflowError:
                return self.reply(413, {"error": "image too large"})
            began = time.time()
            try:
                answer = locator.locate(image, *lens)
            except ValueError as problem:
                return self.reply(400, {"error": str(problem)})
            answer["ms"] = round((time.time() - began) * 1000)
            os.makedirs(PHONE_FRAMES, exist_ok=True)
            result = f"{answer.get('room', 'one')}_{'found' if answer['ok'] else 'nofix'}_{answer['inliers']}"
            with open(os.path.join(PHONE_FRAMES, f"{time.strftime('%H%M%S')}_{int(began * 1000) % 1000:03d}_{result}.jpg"), "wb") as handle:
                handle.write(image)
            line = f"{time.strftime('%H:%M:%S')}  {'found ' if answer['ok'] else 'no fix'}  inliers {answer['inliers']:>4}  {answer['ms']:>5} ms"
            if answer.get("room"):
                line += f"  {answer['room']:<10}"
            if answer["ok"]:
                line += f"  x {answer['x']:+.2f}  z {answer['z']:+.2f}  height {answer['y']:.2f}"
            print("   " + line, flush=True)
            log.write(line + "\n")
            log.flush()
            self.reply(200, answer)

        def log_message(self, *_):
            pass

    return Handler


TAILSCALE = r"C:\Program Files\Tailscale\tailscale.exe"


def fixed_address(port):
    if not os.path.isfile(TAILSCALE):
        return None
    status = subprocess.run([TAILSCALE, "status", "--json"], capture_output=True, text=True, encoding="utf-8", errors="replace")
    try:
        me = json.loads(status.stdout)
    except ValueError:
        return None
    name = (me.get("Self") or {}).get("DNSName", "").rstrip(".")
    if me.get("BackendState") != "Running" or not name:
        return None
    shared = subprocess.run([TAILSCALE, "funnel", "--bg", str(port)], capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30)
    if shared.returncode != 0:
        print("   Tailscale Funnel did not start:\n   " + (shared.stdout + shared.stderr).strip().replace("\n", "\n   "))
        return None
    return "https://" + name


def show_qr(link):
    import html
    import segno
    import webbrowser

    out = Path(RUNS).parent / "ar_phone_qr.html"
    svg = segno.make(link, error="m").svg_inline(scale=12, border=2)
    out.write_text(f"""<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>NammaSpace AR: scan with your phone</title>
<style>body{{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#0b1220;color:#e2e8f0;font-family:system-ui,sans-serif;text-align:center}}
.qr{{background:#fff;padding:18px;border-radius:18px}}.qr svg{{width:min(70vh,80vw);height:auto;display:block}}h1{{font-weight:600;margin:0 0 18px}}code{{margin-top:16px;color:#7dd3fc;word-break:break-all;max-width:90vw}}</style></head>
<body><h1>Scan to start AR navigation</h1><div class="qr">{svg}</div><code>{html.escape(link)}</code></body></html>""", encoding="utf-8")
    print(f"   QR for phones: {out}", flush=True)
    webbrowser.open(out.as_uri())


def open_tunnel(port, page):
    fixed = fixed_address(port)
    if fixed:
        link = f"{page}?vps={fixed}"
        print(f"\n   Fixed address (same on every start): {fixed}\n   Phone link: {link}\n", flush=True)
        show_qr(link)
        return
    print("\n   Tailscale is not running or not signed in, so phones cannot reach this server.")
    print("   Open Tailscale from the taskbar and sign in (if it is stuck, run 'Restart-Service Tailscale' as administrator),")
    print("   then start this server again.\n", flush=True)


def serve_venue(arguments, venue):
    stages = Stages("STEP 5", 2)
    try:
        print(" rooms: " + ", ".join(f"{room} ({run})" for room, run in venue.items()))
        def load():
            locators = {}
            for room, run in venue.items():
                with open(run / "world" / "world.json", encoding="utf-8") as handle:
                    locators[room] = Locator(run / "vps", json.load(handle))
            return Rooms(locators)
        rooms = stages.run("load both room maps onto the GPU", load)
        log = open(venue["auditorium"] / "vps" / "server_log.txt", "a", encoding="utf-8")
        log.write(f"--- server started {time.strftime('%Y-%m-%d %H:%M:%S')} (lobby + auditorium)\n")
        server = http.server.ThreadingHTTPServer(("127.0.0.1", arguments.port), make_handler(rooms, log))
        if not arguments.no_tunnel:
            open_tunnel(arguments.port, arguments.page or PAGES["round3_auditorium"])
        stages.run("start the server", lambda: None)
        print(f"\n AR server running on http://localhost:{arguments.port} ({rooms.device}) for the lobby and the auditorium. Close this window to stop it.")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
    except StopPipeline:
        sys.exit(1)


def main():
    parser = argparse.ArgumentParser(description="STEP 5: the laptop finds the phone's position from its camera view (hloc)")
    parser.add_argument("--run", help="run folder (default: round3_auditorium, else the newest finished run in workspace/runs)")
    parser.add_argument("--frames", help="folder with the images COLMAP used (default: <run>/frames)")
    parser.add_argument("--port", type=int, default=8770)
    parser.add_argument("--page", help="the AR page the phone opens (default: the page for the run's room)")
    parser.add_argument("--no-tunnel", action="store_true", help="serve on this laptop only, without the Tailscale address")
    parser.add_argument("--build-only", action="store_true", help="build the AR map and stop")
    arguments = parser.parse_args()

    stages = Stages("STEP 5", 2 if arguments.build_only else 3)
    try:
        venue = {room: Path(RUNS) / f"round3_{room}" for room in ("auditorium", "lobby")}
        if not arguments.run and not arguments.build_only and all((run / "vps" / "sfm" / "images.bin").is_file() for run in venue.values()):
            return serve_venue(arguments, venue)
        main_room = venue["auditorium"]
        run = Path(arguments.run) if arguments.run else main_room if (main_room / "vps" / "sfm" / "images.bin").is_file() else newest_run()
        frames = Path(arguments.frames) if arguments.frames else run / "frames"
        sparse = run / "colmap" / "best"
        out = run / "vps"
        print(f" run: {run}")
        if (out / "sfm" / "images.bin").is_file():
            stages.run("AR map already built, reusing it", lambda: None)
        else:
            stages.run("build the AR map from the COLMAP images", lambda: build_map(frames, sparse, out))
        with open(run / "world" / "world.json", encoding="utf-8") as handle:
            world = json.load(handle)
        locator = stages.run("load the models onto the GPU", lambda: Locator(out, world))
        if arguments.build_only:
            return
        log = open(out / "server_log.txt", "a", encoding="utf-8")
        log.write(f"--- server started {time.strftime('%Y-%m-%d %H:%M:%S')}\n")
        server = http.server.ThreadingHTTPServer(("127.0.0.1", arguments.port), make_handler(locator, log))
        if not arguments.no_tunnel:
            open_tunnel(arguments.port, arguments.page or PAGES.get(run.name, "https://namma-space.pages.dev/ar/hallway-4k/"))
        print(f"\n AR server running on http://localhost:{arguments.port} ({locator.device}). Close this window to stop it.")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
    except StopPipeline:
        sys.exit(1)


if __name__ == "__main__":
    main()
