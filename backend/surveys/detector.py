"""Turns one video into detections, a road strip, thumbnails and a condition score."""
import json
import math
import shutil
import subprocess
import time
from pathlib import Path

import brotli
import cv2
import numpy as np
from django.conf import settings

from . import sanity
from .unroll import Unroller


class BadVideo(Exception):
    """The file itself is the problem, so retrying will not help."""


def tool(name, *args, timeout=1800):
    path = shutil.which(name)
    if not path:
        raise RuntimeError(f"{name} is not installed on this worker")
    try:
        return subprocess.run([path, "-v", "error", *args], check=True, capture_output=True, text=True, timeout=timeout).stdout
    except subprocess.CalledProcessError:
        raise BadVideo("This file could not be read as a video.")


def probe(src):
    out = tool("ffprobe", "-protocol_whitelist", "file", "-select_streams", "v:0", "-show_entries",
               "stream=codec_name,pix_fmt,width,height:format=duration", "-of", "json", str(src), timeout=30)
    data = json.loads(out)
    if not data.get("streams"):
        raise BadVideo("There is no video in this file.")
    duration = float(data.get("format", {}).get("duration") or 0)
    if duration > settings.MAX_VIDEO_SECONDS:
        raise BadVideo(f"Videos can be at most {settings.MAX_VIDEO_SECONDS // 60} minutes long.")
    return data["streams"][0]


def playable(src, out):
    """An H.264 MP4 whose index comes first, so browsers start playing before the download finishes."""
    info = probe(src)
    if info["codec_name"] == "h264" and info.get("pix_fmt") in ("yuv420p", "yuvj420p") and info["width"] <= 1920:
        codec = ["-c:v", "copy"]
    else:
        codec = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p",
                 "-vf", "scale='trunc(min(1920,iw)/2)*2':-2"]
    tool("ffmpeg", "-y", "-protocol_whitelist", "file", "-i", str(src), "-map", "0:v:0", *codec, "-an",
         "-movflags", "+faststart", str(out))


def load():
    import torch
    from ultralytics import YOLO
    if not Path(settings.MODEL_PATH).exists():
        raise RuntimeError(f"Detector weights are missing: {settings.MODEL_PATH}")
    device = "mps" if torch.backends.mps.is_available() else 0 if torch.cuda.is_available() else "cpu"
    objects = YOLO(settings.OBJECT_MODEL_PATH) if Path(settings.OBJECT_MODEL_PATH).exists() else None
    return YOLO(settings.MODEL_PATH), objects, device  # fresh instances per video, so tracker ids start clean


def severity(area):
    return "high" if area > .04 else "medium" if area > .012 else "low"


def scan(video, out, on_start, on_frames, alive):
    """Detect every frame. `on_frames(start, frames, progress)` fires a few times a second."""
    model, objects, device = load()
    cap = cv2.VideoCapture(str(video))
    fps = cap.get(cv2.CAP_PROP_FPS) or 25
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 0
    width, height = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    on_start(fps=fps, width=width, height=height)

    half = {} if device == "cpu" else {"quantize": 16}
    road = Unroller(width, height)
    frames, tracks, sent, last_push = [], {}, 0, time.monotonic()
    poster, solid, look_every = None, [], max(round(fps / 6), 1)
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        t = round(len(frames) / fps, 3)
        result = model.track(frame, persist=True, tracker="bytetrack.yaml", conf=.25, imgsz=512, device=device,
                             verbose=False, **half)[0]
        road.add(frame)
        if objects and len(frames) % look_every == 0:
            seen = objects.predict(frame, conf=.25, imgsz=512, device=device, verbose=False, **half)[0]
            solid = [b for b, c in zip(seen.boxes.xyxyn.tolist(), seen.boxes.cls.tolist()) if seen.names[int(c)] in sanity.SOLID]
        boxes = []
        if result.boxes is not None and result.boxes.id is not None:
            for tid, n, px, conf in zip(result.boxes.id.int().tolist(), result.boxes.xyxyn.tolist(),
                                        result.boxes.xyxy.tolist(), result.boxes.conf.tolist()):
                x1, y1, x2, y2 = n
                cover = sanity.covered(n, solid)
                boxes.append([tid, *(round(v, 4) for v in n), round(conf, 3)])
                area = (x2 - x1) * (y2 - y1)
                tr = tracks.setdefault(tid, {"first": t, "hits": 0, "boxes": [], "cover": [], "area": 0, "conf": 0, "near": 1e9, "strip": None})
                tr.update(last=t, hits=tr["hits"] + 1, conf=max(tr["conf"], conf))
                tr["boxes"].append((t, *n))
                tr["cover"].append(cover)
                if cover > .7:
                    boxes.pop()  # do not flash it on the live view either
                spot, away = road.locate(px)
                away += 400 if y2 > .985 else 0  # prefer boxes not cut off by the frame
                if spot and away < tr["near"]:
                    tr.update(near=away, strip=spot)
                if area > tr["area"]:
                    a, b, c, d = map(int, px)
                    pad = int(max(c - a, d - b) * .3) + 6
                    tr.update(area=area, peak=t, x=(x1 + x2) / 2,
                              crop=frame[max(b - pad, 0):d + pad, max(a - pad, 0):c + pad].copy())
        busy = sum((b[3] - b[1]) * (b[4] - b[2]) for b in boxes)
        if poster is None or busy > poster[0]:
            poster = (busy, frame.copy())
        frames.append([t, boxes])
        if time.monotonic() - last_push > .35:
            if not alive():
                cap.release()
                return None
            on_frames(sent, frames[sent:], min(len(frames) / total, .97) if total else 0,
                      sum(v["hits"] >= 3 for v in tracks.values()))
            sent, last_push = len(frames), time.monotonic()
    cap.release()
    if not frames:
        raise BadVideo("No frames could be read from this video.")
    on_frames(sent, frames[sent:], .98, sum(v["hits"] >= 3 for v in tracks.values()))
    return finish(out, frames, tracks, road, poster[1], fps)


def finish(out, frames, tracks, road, poster, fps):
    # Drop one- and two-frame flickers, merge repeats, then number the rest in the order you meet them.
    tracks = {k: v for k, v in tracks.items() if v["hits"] >= 3}
    height, width = poster.shape[:2]
    for k in sanity.reject(tracks, road.moving(fps), width / height):
        del tracks[k]
    same = merge_repeats(tracks)
    kept = sorted(tracks, key=lambda k: tracks[k]["peak"])
    number = {old: n for n, old in enumerate(kept, 1)}
    number.update({old: number[new] for old, new in same.items()})
    frames = [[t, [[number[b[0]], *b[1:]] for b in boxes if b[0] in number]] for t, boxes in frames]
    fill_gaps(frames, int(fps * .3))

    tiles, length = road.finish(fps)
    (out / "strip").mkdir()
    (out / "thumbs").mkdir()
    for i, tile in enumerate(tiles):
        cv2.imwrite(str(out / f"strip/{i}.webp"), tile, [cv2.IMWRITE_WEBP_QUALITY, 82])
    scale = 960 / poster.shape[1]
    cv2.imwrite(str(out / "poster.webp"), cv2.resize(poster, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA),
                [cv2.IMWRITE_WEBP_QUALITY, 80])

    rows = []
    for n, old in enumerate(kept, 1):
        v = tracks[old]
        crop = v["crop"]
        s = 320 / max(crop.shape[:2])
        cv2.imwrite(str(out / f"thumbs/{n}.webp"), cv2.resize(crop, None, fx=s, fy=s, interpolation=cv2.INTER_AREA if s < 1 else cv2.INTER_CUBIC),
                    [cv2.IMWRITE_WEBP_QUALITY, 78])
        spot = v["strip"] if tiles else None
        if spot:
            spot = [min(max(spot[0], 0), length), *spot[1:]]
        rows.append({"number": n, "severity": severity(v["area"]), "first_t": v["first"], "peak_t": v["peak"], "last_t": v["last"],
                     "confidence": round(v["conf"], 3), "area": round(v["area"], 5), "x": round(v["x"], 4), "strip": spot})

    # Condition: how much of the view is damaged, and how often new potholes turn up.
    duration = len(frames) / fps
    coverage = float(np.mean([min(sum((b[3] - b[1]) * (b[4] - b[2]) for b in bs), 1) for _, bs in frames]))
    density = len(rows) / max(duration, 1) * 10
    score = round(100 * math.exp(-(coverage * 4 + density * .02)))

    payload = json.dumps({"fps": fps, "frames": frames, "severity": {r["number"]: r["severity"] for r in rows},
                          "strip": road.offsets if tiles else None,
                          "marks": [[r["number"], *r["strip"]] for r in rows if r["strip"]]}, separators=(",", ":")).encode()
    (out / "detections.json").write_bytes(payload)
    (out / "detections.json.br").write_bytes(brotli.compress(payload, quality=9))
    return {"rows": rows, "duration": duration, "score": score, "strip_tiles": len(tiles), "strip_length": length}


def merge_repeats(tracks):
    """When the tracker loses a pothole and finds it again it gets a new id. Two tracks that sit on the same
    patch of road and were never on screen together are one pothole. Returns {dropped id: kept id}."""
    same, placed = {}, []
    for k in sorted(tracks, key=lambda k: tracks[k]["first"]):
        v = tracks[k]
        for j in placed if v["strip"] else ():
            u = tracks[j]
            (ax, ay, aw, ah), (bx, by, bw, bh) = u["strip"], v["strip"]
            shared = max(0, min(ax + aw, bx + bw) - max(ax, bx)) * max(0, min(ay + ah, by + bh) - max(ay, by))
            if u["last"] < v["first"] and shared > .5 * min(aw * ah, bw * bh):
                best = max(u, v, key=lambda t: t["area"])
                nearest = min(u, v, key=lambda t: t["near"])
                tracks[j] = {**best, "first": u["first"], "last": v["last"], "conf": max(u["conf"], v["conf"]),
                             "hits": u["hits"] + v["hits"], "near": nearest["near"], "strip": nearest["strip"]}
                same[k] = j
                break
        else:
            if v["strip"]:
                placed.append(k)
    for k in same:
        del tracks[k]
    return same


def fill_gaps(frames, max_gap):
    """Interpolate across brief dropouts so boxes do not blink."""
    last = {}
    for i, (_, boxes) in enumerate(frames):
        for box in list(boxes):
            if box[0] in last:
                j, prev = last[box[0]]
                if 1 < i - j <= max_gap + 1:
                    for k in range(j + 1, i):
                        w = (k - j) / (i - j)
                        frames[k][1].append([box[0], *(round(a + (b - a) * w, 4) for a, b in zip(prev[1:], box[1:]))])
            last[box[0]] = (i, box)


COLORS = {"high": (141, 59, 255), "medium": (26, 194, 255), "low": (255, 255, 255)}  # BGR marking paint


def render(video, target, data):
    """Burn the detections into every frame at the source size and frame rate."""
    cap = cv2.VideoCapture(str(video))
    width, height = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    enc = subprocess.Popen(
        [shutil.which("ffmpeg"), "-y", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{width}x{height}",
         "-r", str(data["fps"]), "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p",
         "-movflags", "+faststart", str(target)], stdin=subprocess.PIPE)
    thick = max(round(width / 640), 2)
    try:
        for _, boxes in data["frames"]:
            ok, frame = cap.read()
            if not ok:
                break
            for n, x1, y1, x2, y2, _conf in boxes:
                color = COLORS[data["severity"][str(n)]]
                a, b = (int(x1 * width), int(y1 * height)), (int(x2 * width), int(y2 * height))
                cv2.rectangle(frame, a, b, color, thick, cv2.LINE_AA)
                if (x2 - x1) * (y2 - y1) > .004:
                    cv2.putText(frame, str(n), (a[0], max(a[1] - 6, 14)), cv2.FONT_HERSHEY_SIMPLEX, width / 1900, color, thick, cv2.LINE_AA)
            enc.stdin.write(frame.tobytes())
    finally:
        cap.release()
        enc.stdin.close()
        if enc.wait() != 0:
            raise RuntimeError("ffmpeg failed while rendering the marked-up video")
