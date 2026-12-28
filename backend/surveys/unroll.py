"""Unroll dashcam footage into one long top-down photograph of the road.

Each frame's road surface is warped to a bird's-eye view, the shift between neighbouring frames gives the
distance travelled, and a feathered band from each frame is laid down at that distance.
Coordinates on the strip: x grows with distance driven, y=0 is the left edge of the road.
"""
import cv2
import numpy as np

WIDE, DEEP = 480, 640  # bird's-eye patch: across the road, along the road
BAND = (int(DEEP * .45), int(DEEP * .85))
CENTER = int(DEEP * .69)
TILE = 2048


class Unroller:
    def __init__(self, width, height):
        src = np.float32([(width * .30, height * .5), (width * .70, height * .5), (width * 1.1, height), (-width * .1, height)])
        self.m = cv2.getPerspectiveTransform(src, np.float32([(0, 0), (WIDE, 0), (WIDE, DEEP), (0, DEEP)]))
        self.window = cv2.createHanningWindow((WIDE, DEEP), cv2.CV_32F)
        rows = np.arange(BAND[1] - BAND[0]) + BAND[0]
        self.weight = (np.exp(-((rows - CENTER) / 14.) ** 2)[:, None, None] + 1e-6).astype(np.float32)[::-1]
        self.prev, self.travel, self.offsets, self.steps = None, 0., [], []
        size = 4096 + DEEP
        self.acc, self.wt = np.zeros((size, WIDE, 3), np.float32), np.zeros((size, 1, 1), np.float32)
        self.origin = DEEP - BAND[1]  # distance where the strip begins
        self.base, self.tiles = self.origin, []  # distance at acc[0]; finished tiles

    def add(self, frame):
        patch = cv2.warpPerspective(frame, self.m, (WIDE, DEEP))
        gray = cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY).astype(np.float32)
        if self.prev is not None:
            (_, step), response = cv2.phaseCorrelate(self.prev, gray, self.window)
            usual = float(np.median(self.steps[-60:])) if self.steps else 0.
            if response < .05 or step < -2 or (len(self.steps) > 10 and step > 5 * max(usual, 2)):
                step = usual  # blur, glare or a cut: assume steady speed
            self.steps.append(max(step, 0.))
            self.travel += max(step, 0.)
        self.prev = gray
        start = self.travel + DEEP - BAND[1]  # distance of the band's near edge
        self.offsets.append(round(self.travel + DEEP - CENTER - self.origin, 1))
        i = int(start)
        band = cv2.warpAffine(patch, np.float32([[1, 0, 0], [0, 1, -(start - i)]]), (WIDE, DEEP))[BAND[0]:BAND[1]][::-1]
        at = i - self.base
        self.acc[at:at + len(band)] += band * self.weight
        self.wt[at:at + len(band)] += self.weight
        while at >= TILE:
            self._emit(TILE)
            at -= TILE

    def _emit(self, n):
        part = self.acc[:n] / np.maximum(self.wt[:n], 1e-9)
        # rows run along the road; transpose so the road runs left to right with its left side on top
        self.tiles.append(cv2.transpose(part.astype(np.uint8)))
        for a in (self.acc, self.wt):
            a[:-n] = a[n:]
            a[-n:] = 0
        self.base += n

    def moving(self, fps):
        return self.travel >= WIDE and self.travel / len(self.offsets) * fps >= 75

    def finish(self, fps):
        """Returns (tiles, length), or ([], 0) if there is no usable road surface to show. A parked camera, or
        handlebars filling the view, both make the ground appear to stand still."""
        if not self.moving(fps):
            return [], 0
        end = int(self.travel + DEEP - CENTER)
        rest = end - self.base
        if rest > 8:
            self._emit(rest)
        return self.tiles, sum(t.shape[1] for t in self.tiles)

    def locate(self, box):
        """Where a detection (x1, y1, x2, y2 in pixels) sits on the strip, and how far its row is from the band.
        Returns None while it is still beyond the part of the road we can flatten reliably."""
        pts = cv2.perspectiveTransform(np.float32([[(box[0], box[1]), (box[2], box[1]), (box[2], box[3]), (box[0], box[3])]]), self.m)[0]
        left, right = pts[:, 0].min(), pts[:, 0].max()
        far, near = max(pts[0, 1], 0), min(pts[2, 1], DEEP)
        # the slanted sides of a warped box overstate its width: use the width halfway down
        mid = (box[1] + box[3]) / 2
        a, b = cv2.perspectiveTransform(np.float32([[(box[0], mid), (box[2], mid)]]), self.m)[0]
        left, right = max(left, a[0]), min(right, b[0])
        wide = right - left
        left, right = max(left, 0), min(right, WIDE)
        # skip what is still far away, and slivers of something mostly off the edge
        if near - far < 6 or right - left < max(12, wide * .4) or pts[2, 1] < DEEP * .2:
            return None, 1e9
        x = self.travel + DEEP - near - self.origin
        return [round(float(v), 1) for v in (x, left, near - far, right - left)], abs((far + near) / 2 - CENTER)
