"""Generate unverified local SwingTrace head candidates. No video upload."""

import argparse
import bisect
import json
import math
import os
import tempfile
import time
from pathlib import Path

os.environ.setdefault(
    "YOLO_CONFIG_DIR", str(Path(tempfile.gettempdir()) / "swingtrace-config")
)
os.environ["YOLO_OFFLINE"] = "true"
os.environ["YOLO_AUTOINSTALL"] = "false"
os.environ["OMP_NUM_THREADS"] = "1"
os.environ.setdefault("MPLCONFIGDIR", str(Path(tempfile.gettempdir()) / "swingtrace-matplotlib"))

parser = argparse.ArgumentParser()
parser.add_argument("video", type=Path)
parser.add_argument("--weights", type=Path, required=True)
parser.add_argument("--output", type=Path, required=True)
parser.add_argument("--start", type=float, default=0)
parser.add_argument("--end", type=float)
parser.add_argument("--max-frames", type=int, default=30, help="Reject larger jobs before inference")
parser.add_argument("--timeline", type=Path, help="Use the indexed times from a local review JSON")
parser.add_argument("--frames", help="Comma-separated zero-based indices for a sparse check with --timeline")
parser.add_argument("--pause", type=float, default=0.25, help="Seconds to rest between predictions")
parser.add_argument("--region", type=int, nargs=4, metavar=("X", "Y", "W", "H"),
                    help="Fixed rectangle in upright source pixels. Leave room for the entire swing")
args = parser.parse_args()
if not math.isfinite(args.pause) or not 0 <= args.pause <= 60:
    raise SystemExit("Choose a pause from 0 to 60 seconds")
if args.frames and (not args.timeline or args.start or args.end is not None):
    raise SystemExit("--frames needs --timeline and replaces --start and --end")
if args.output.exists():
    raise SystemExit("Choose a new output filename")
started = time.monotonic()
if not args.video.is_file() or not args.weights.is_file():
    raise SystemExit("Video and local weights must exist")
import cv2

cv2.setNumThreads(1)
cap = cv2.VideoCapture(str(args.video))
if not cap.isOpened():
    raise SystemExit("Could not open video")
fps = cap.get(cv2.CAP_PROP_FPS)
frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
if not 1 <= fps <= 240 or frames <= 0:
    raise SystemExit("Unknown frame rate or length")
duration = frames / fps
times = None
if args.timeline:
    if args.timeline.stat().st_size > 16_000_000:
        raise SystemExit("Review file too large")
    review = json.loads(args.timeline.read_text(encoding="utf-8"))
    video = review["video"]
    times = review["times"]
    if (review["schema"] != "clubhead-review-v1" or video["name"] != args.video.name
            or video["size"] != args.video.stat().st_size or video["rotation"] != 0
            or len(times) != frames or times[0] != 0 or not math.isfinite(video["duration"])
            or abs(video["duration"] - duration) > 0.002
            or any(not math.isfinite(t) or t >= end for t, end in zip(times, times[1:] + [video["duration"]]))):
        raise SystemExit("Review timeline does not match video")
    duration = video["duration"]
end = duration if args.end is None else min(duration, args.end)
if not 0 <= args.start < end:
    raise SystemExit("Invalid time range")
if args.frames:
    indices = [int(value) for value in args.frames.split(",")]
    if indices != sorted(set(indices)) or indices[0] < 0 or indices[-1] >= frames:
        raise SystemExit("Frame indices must be unique, increasing and inside the video")
elif times:
    indices = range(bisect.bisect_left(times, args.start), bisect.bisect_left(times, end))
else:
    indices = range(int(args.start * fps), min(frames, int(end * fps)))
if not 0 < len(indices) <= args.max_frames:
    raise SystemExit(f"Choose a range with 1–{args.max_frames} frames")

import torch
from ultralytics import YOLO

torch.set_num_threads(1)
torch.set_num_interop_threads(1)
model = YOLO(str(args.weights))
samples = []
width = height = 0
next_index = 0
for idx in indices:
    if samples:
        time.sleep(args.pause)
    if idx != next_index and not cap.set(cv2.CAP_PROP_POS_FRAMES, idx):
        raise SystemExit("Decoder cannot seek to requested frame")
    ok, frame = cap.read()
    next_index = idx + 1
    if not ok:
        raise SystemExit(f"Decode failed at frame {idx}; no output written")
    height, width = frame.shape[:2]
    if times:
        decoded = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000
        if (not math.isfinite(decoded) or abs(decoded - times[idx]) > 0.0001
                or (width, height) != (video["width"], video["height"])):
            raise SystemExit(f"Unexpected decoder time or orientation at frame {idx}. No output written")
    x0, y0, w, h = args.region or (0, 0, width, height)
    if min(x0, y0) < 0 or min(w, h) < 32 or x0 + w > width or y0 + h > height:
        raise SystemExit("Detection region outside upright frame or too small")
    result = model.predict(frame[y0:y0+h, x0:x0+w], conf=0.25, classes=[1], device="cpu", verbose=False)[
        0
    ]
    boxes = result.boxes.xyxy.cpu().numpy()
    scores = result.boxes.conf.cpu().numpy()
    sample = {"t": times[idx] if times else idx / fps, "x": None}
    if len(boxes) == 1:
        left, top, right, bottom = map(float, boxes[0])
        if not args.region or (left > 1 and top > 1 and right < w - 1 and bottom < h - 1):
            sample.update(
                x=(x0 + (left + right) / 2) / width,
                y=(y0 + (top + bottom) / 2) / height,
                confidence=float(scores[0]),
            )
    samples.append(sample)
    print(f"Frame {len(samples)}/{len(indices)} (index {idx})", flush=True)
cap.release()
data = {
    "schema": "clubhead-candidates-v1" if times else "swingtrace-candidates-v1",
    "video": {
        "name": args.video.name,
        "size": args.video.stat().st_size,
        "width": width,
        "height": height,
        "rotation": 0,
        "fps": fps,
        "duration": duration,
    },
    "samples": samples,
    "region": args.region,
    "processingSeconds": time.monotonic() - started,
}
payload = json.dumps(data, allow_nan=False)
with args.output.open("x", encoding="utf-8") as output:
    output.write(payload)
print(f"Wrote {len(samples)} frames to {args.output}; candidates need review")
