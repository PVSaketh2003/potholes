"""Throws out detections that cannot be potholes.

The pothole model was trained only on pictures that contain potholes, so it has never been shown what is not one:
it happily outlines mirrors, handlebars, gloves and concrete blocks. A general object detector knows those things,
and simple geometry covers most of the rest.
"""
import numpy as np

SOLID = {"person", "bicycle", "car", "motorcycle", "bus", "train", "truck", "boat", "traffic light", "fire hydrant",
         "stop sign", "bench", "bird", "cat", "dog", "horse", "sheep", "cow", "backpack", "umbrella", "handbag", "suitcase"}


def covered(box, objects):
    """Largest share of the box that lies inside a single object. Boxes are x1, y1, x2, y2."""
    area = max((box[2] - box[0]) * (box[3] - box[1]), 1e-9)
    return max((max(0, min(box[2], o[2]) - max(box[0], o[0])) * max(0, min(box[3], o[3]) - max(box[1], o[1])) / area
                for o in objects), default=0.)


def overlap(a, b):
    both = max(0, min(a[2], b[2]) - max(a[0], b[0])) * max(0, min(a[3], b[3]) - max(a[1], b[1]))
    return both / max((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - both, 1e-9)


def reject(tracks, moving, aspect):
    """Ids of tracks that are not potholes. Each track has conf, boxes [(t, x1, y1, x2, y2)] and cover [share].
    `aspect` is frame width / height."""
    out, on_vehicle, middle = set(), [], {}
    for k, v in tracks.items():
        boxes = np.array(v["boxes"])
        t, box = boxes[:, 0], np.median(boxes[:, 1:], axis=0)
        middle[k] = box
        y = (boxes[:, 2] + boxes[:, 4]) / 2
        seconds = t[-1] - t[0]
        drop = (y[-1] - y[0]) / max(seconds, .04)  # screen heights per second, downwards
        tall = (box[3] - box[1]) / max((box[2] - box[0]) * aspect, 1e-9)
        cut = box[0] < .01 or box[2] > .99 or box[3] > .985
        if np.mean(v["cover"]) > .5:
            out.add(k)
            on_vehicle.append(box)
        elif v["conf"] < .45:
            out.add(k)  # never once convincing
        elif np.median(y) < .1:
            out.add(k)  # sky, trees and buildings; the road is never up there
        elif moving and (drop < -.05 or (np.median(y) > .7 and drop < .08)):
            out.add(k)  # the road flows down the picture; this did not, so it is attached to the camera's vehicle
            on_vehicle.append(box)
        elif tall > .78 and np.median(y) < .62 and not cut:
            out.add(k)  # holes are flat, so at a distance they look wide; this stands up
    if len(on_vehicle) >= 3:  # short glimpses of the same mirror or handlebar
        # With no mapped road and a lot of vehicle in view, be stricter: real holes pass through, they do not sit there.
        limit = .2 if len(on_vehicle) >= 6 and not moving else .5
        out |= {k for k, box in middle.items() if k not in out and max(overlap(box, o) for o in on_vehicle) > limit}
    return out
