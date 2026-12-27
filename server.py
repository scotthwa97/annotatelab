"""Local, single-user AnnotateLab server and SAM 2.1 image predictor."""
import argparse
import json
import math
import os
from pathlib import Path
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
RUNTIME = ROOT / ".runtime"
RUNTIME.mkdir(exist_ok=True)
for name in ("TMPDIR", "XDG_CACHE_HOME", "TORCH_HOME", "MPLCONFIGDIR", "HF_HOME"):
    os.environ[name] = str(RUNTIME)
os.environ["PYTORCH_ENABLE_MPS_FALLBACK"] = "1"
sys.dont_write_bytecode = True
sys.path.insert(0, str(ROOT / "vendor"))

CHECKPOINT = ROOT / "models" / "sam2.1_hiera_large.pt"
MODEL_CFG = "configs/sam2.1/sam2.1_hiera_l.yaml"
ASSETS = {"index.html", "icons.js", "style.css", "app.js", "sam.js", "library.js", "editor.js",
          "points.js", "formats.js", "restore.js", "samples/pollinators.js", "samples/seed.js"}
MIME = {".js": "text/javascript", ".css": "text/css", ".html": "text/html"}
MAX_PIXELS = 16777216


class MissingImage(Exception):
    """The predictor has moved to another image or was restarted."""


class Segmenter:
    def __init__(self):
        self.predictor = None
        self.image = None
        self.lock = Lock()
        self.device = None

    def load(self):
        import torch
        from sam2.build_sam import build_sam2
        from sam2.sam2_image_predictor import SAM2ImagePredictor

        if not CHECKPOINT.is_file() or CHECKPOINT.stat().st_size != 898083611:
            raise RuntimeError("Missing or incomplete SAM 2.1 Hiera Large checkpoint.")
        self.device = "mps" if torch.backends.mps.is_available() else "cpu"
        model = build_sam2(MODEL_CFG, str(CHECKPOINT), device=self.device)
        self.predictor = SAM2ImagePredictor(model)
        print(f"SAM 2.1 Hiera Large ready on {self.device.upper()}", flush=True)

    def predict(self, info, rgba):
        import numpy as np
        import torch

        width, height = info["width"], info["height"]
        if not all(type(v) is int and 0 < v <= 16384 for v in (width, height)) or width * height > MAX_PIXELS:
            raise ValueError("Invalid image dimensions.")
        key = info["key"]
        if not isinstance(key, str) or not 0 < len(key) <= 80:
            raise ValueError("Missing image identifier.")
        points, box = info["points"], info.get("box")
        if len(points) > 4096:
            raise ValueError("Use fewer than 4,097 point prompts per object.")
        if box is not None:
            a, b, c, d = box
            if not (0 <= a < c <= width and 0 <= b < d <= height):
                raise ValueError("Draw a box inside the image.")
        coords, labels = [], []
        for p in points:
            x, y, label = p["x"], p["y"], p["label"]
            if not (0 <= x < width and 0 <= y < height and label in (0, 1)):
                raise ValueError("A prompt lies outside the image.")
            coords.append([x, y])
            labels.append(label)
        if box is None and 1 not in labels:
            raise ValueError("Place an include point or draw a box first.")

        with self.lock, torch.inference_mode():
            signature = (key, width, height)
            if not rgba and signature != self.image:
                raise MissingImage
            if self.predictor is None:
                self.load()
            if rgba:
                if len(rgba) != width * height * 4:
                    raise ValueError("Image data has the wrong size.")
                rgb = np.frombuffer(rgba, dtype=np.uint8).reshape(height, width, 4)[:, :, :3].copy()
                self.image = None
                self.predictor.set_image(rgb)
                self.image = signature

            # The same single-mask workflow as generate_masks.py. A new set of
            # prompts can reuse the current image embedding without re-encoding.
            masks, scores, _ = self.predictor.predict(
                point_coords=np.asarray(coords, dtype=np.float32) if coords else None,
                point_labels=np.asarray(labels, dtype=np.int32) if labels else None,
                box=np.asarray(box, dtype=np.float32) if box is not None else None,
                multimask_output=False,
            )
            mask = masks[0].astype(np.uint8)
            if mask.shape != (height, width) or not math.isfinite(float(scores[0])):
                raise RuntimeError("Invalid SAM 2 prediction.")
            return mask.tobytes()


model = Segmenter()


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, data, mime="text/plain"):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Frame-Options", "DENY")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.headers.get("Host") != self.server.host:
            return self.reply(403, b"Local access only")
        name = urlsplit(self.path).path[1:] or "index.html"
        if name == "api/status":
            return self.reply(200, b"AnnotateLab-SAM2")
        if name == "favicon.ico":
            return self.reply(204, b"")
        if name not in ASSETS:
            return self.reply(404, b"Unknown resource")
        path = ROOT / name
        return self.reply(200, path.read_bytes(), MIME[path.suffix])

    def do_POST(self):
        if (self.path != "/api/predict" or self.headers.get("Host") != self.server.host
                or self.headers.get("Origin") != "http://" + self.server.host
                or self.headers.get("Content-Type") != "application/octet-stream"):
            return self.reply(403, b"Use the local AnnotateLab page.")
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 2 < length <= MAX_PIXELS * 4 + 524288:
                return self.reply(413, b"Image or prompts are too large.")
            header = self.rfile.readline(min(length, 524288))
            if not header.endswith(b"\n"):
                return self.reply(400, b"Invalid header")
            raw = self.rfile.read(length - len(header))
            if not CHECKPOINT.is_file() or CHECKPOINT.stat().st_size != 898083611:
                return self.reply(503, b"Set up SAM 2 and run python models/download.py to enable predictions. You can use Brush and Erase now.")
            mask = model.predict(json.loads(header), raw)
        except (ImportError, FileNotFoundError):
            return self.reply(503, b"Install SAM 2 and its Python dependencies using the README. Brush and Erase work without the model.")
        except MissingImage:
            return self.reply(409, b"Send image again.")
        except (TypeError, ValueError, KeyError, IndexError):
            return self.reply(400, b"Check image dimensions and prompts.")
        except Exception:
            import traceback
            traceback.print_exc()
            return self.reply(500, b"SAM 2 could not run. See the launcher window for details. Brush and Erase still work.")
        self.reply(200, mask, "application/octet-stream")

    def log_message(self, *args):
        pass


def launch_window(url):
    """Keep the standalone application's browser data alongside this project."""
    profile = RUNTIME / "browser"
    exports = ROOT / "exports"
    exports.mkdir(exist_ok=True)
    prefs = profile / "Default" / "Preferences"
    if not profile.exists():
        prefs.parent.mkdir(parents=True)
        prefs.write_text(json.dumps({"download": {"default_directory": str(exports)}}))
    chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    subprocess.Popen([chrome, "--app=" + url, "--user-data-dir=" + str(profile),
                      "--no-first-run", "--no-default-browser-check", "--disable-sync",
                      "--disable-background-networking", "--window-size=1280,810"],
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--port", type=int, default=8791)
    args = parser.parse_args()
    host = f"127.0.0.1:{args.port}"
    url = "http://" + host + "/"
    try:
        server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    except OSError:
        from http.client import HTTPConnection
        conn = HTTPConnection("127.0.0.1", args.port, timeout=2)
        conn.request("GET", "/api/status")
        if conn.getresponse().read(64) == b"AnnotateLab-SAM2" and not args.no_browser:
            launch_window(url)
            return
        raise
    server.host = host
    print(f"AnnotateLab   {url}\nKeep this window open. Press Control-C to stop.", flush=True)
    if not args.no_browser:
        launch_window(url)
    with server:
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
