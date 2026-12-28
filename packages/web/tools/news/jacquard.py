# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy==2.3.5", "opencv-python-headless==4.13.0.92"]
# ///
"""Bake the presenter's jacquard from the supplied 24 fps turntable.

uv run tools/news/jacquard.py /path/to/announcer-tpose-360-ref-outfit-final.mp4
"""

import argparse
import hashlib
from pathlib import Path

import cv2 as cv
import numpy as np

from video_landmarks import FRAME_COUNT, VIDEO_SHA256

# Nearest frames to the eight compass points in newsTurntable.ts.
VIEWS = (0, 64, 108, 161, 216, 272, 324, 378)
RADIUS = 4
WIDTH, HEIGHT = 2048, 1280
TARGET = Path(__file__).parents[2] / "public/models/news/jacquard.jpg"


def samples(path):
    wrong_video = hashlib.sha256(path.read_bytes()).hexdigest() != VIDEO_SHA256
    if wrong_video:
        raise ValueError("Expected announcer-tpose-360-ref-outfit-final.mp4")
    keep = {(v + i) % FRAME_COUNT for v in VIEWS for i in range(-RADIUS, RADIUS + 1)}
    capture = cv.VideoCapture(str(path))
    images = {}
    try:
        for index in range(FRAME_COUNT):
            available = capture.grab()
            missing_frame = not available
            if missing_frame:
                raise ValueError(f"Missing frame {index}")
            unused = index not in keep
            if unused:
                continue
            ok, frame = capture.retrieve()
            corrupt_frame = not ok
            if corrupt_frame:
                raise ValueError(f"Cannot decode frame {index}")
            images[index] = cv.cvtColor(frame[270:515, 540:740], cv.COLOR_BGR2GRAY)
    finally:
        capture.release()
    return images


def register(images, center):
    # The hem moves independently of the waistband. A single rigid alignment
    # would retain a double image of the folds at oblique angles.
    ref = images[center]
    yy, xx = np.indices(ref.shape, dtype=np.float32)
    base = ref.astype(np.float32)
    color = base.copy()
    weight = np.ones_like(color)
    for delta in range(-RADIUS, RADIUS + 1):
        reference = delta == 0
        if reference:
            continue
        frame = images[(center + delta) % FRAME_COUNT]
        flow = cv.calcOpticalFlowFarneback(ref, frame, None, 0.5, 3, 17, 4, 5, 1.1, 0)
        aligned = cv.remap(frame, xx + flow[..., 0], yy + flow[..., 1], cv.INTER_CUBIC)
        confidence = 1 / (1 + ((aligned - base) / 9) ** 2)
        color += aligned * confidence
        weight += confidence
    return color / weight


def panel(images, sector, fraction, y):
    merged = register(images, VIEWS[sector])
    dark = images[VIEWS[sector]] < 125
    left = np.argmax(dark, axis=1)
    right = dark.shape[1] - 1 - np.argmax(dark[:, ::-1], axis=1)
    edges = cv.GaussianBlur(np.column_stack((left, right)).astype(np.float32), (1, 15), 2.4)
    # The projected half width depends on yaw. The centre ray intersects an
    # elliptical skirt at a different pattern coordinate than a cylinder.
    yaw = sector * np.pi / 4
    facing = np.arctan2(0.75 * np.sin(yaw), np.cos(yaw))
    x = np.sin(2 * np.pi * fraction - facing)
    lo, hi = [np.interp(y[:, 0], np.arange(len(col)), col)[:, None] for col in edges.T]
    px = 0.5 * (hi + lo + x * (hi - lo))
    # Remove the studio's broad lighting before shading the garment in 3D.
    relief = merged - cv.GaussianBlur(merged, (0, 0), 5.5)
    contrast = cv.GaussianBlur(relief**2, (0, 0), 10)
    relief /= np.sqrt(contrast + 45)
    return cv.remap(relief, px.astype(np.float32), np.broadcast_to(y, px.shape), cv.INTER_CUBIC)


def unwrap(images):
    # Keep the centre of each view. A full-width crossfade would superpose
    # two different parts of the pattern wherever the silhouette departs
    # from the ellipse. The last join wraps across the centre-back vent.
    u = (np.arange(WIDTH, dtype=np.float32) + 0.5) / WIDTH - 0.5
    v = (np.arange(HEIGHT, dtype=np.float32)[:, None] + 0.5) / HEIGHT
    # Exclude the belt shadow and hem edge. The narrow belt uses a separate
    # strip of the same cloth, with the seam modelled by the garment.
    y = np.where(v < 0.08, 64 + 240 * v, 22 + 215 * (v - 0.08) / 0.92)
    value = np.zeros((HEIGHT, WIDTH), np.float32)
    norm = np.zeros(WIDTH, np.float32)
    for sector in range(len(VIEWS)):
        distance = np.abs((u - sector / len(VIEWS) + 0.5) % 1 - 0.5) * len(VIEWS)
        use = distance < 0.61
        t = np.clip((0.61 - distance[use]) / 0.22, 0, 1)
        w = t * t * (3 - 2 * t)
        value[:, use] += panel(images, sector, u[use], y) * w
        norm[use] += w * w
    return value / np.sqrt(norm)


def weave(value):
    # The source resolves the motif, not individual threads. Reconstruct
    # crossings on a fixed loom so the raised parts follow its contours.
    rng = np.random.default_rng(20261228)
    y, x = np.indices(value.shape, dtype=np.float32)
    # Continuous stripes look like scanner lines. Vary the twist over short
    # runs of each yarn and change which yarn is exposed along the motif.
    fibers = rng.standard_normal(value.shape, dtype=np.float32)
    # A constant twill phase leaves a diagonal grid even after mip filtering.
    # Let neighbouring yarns bend together, without displacing the film motif.
    tension = rng.standard_normal((*value.shape, 2), dtype=np.float32)
    bend = cv.GaussianBlur(tension, (0, 0), 4.2) * 12
    u, v = x + bend[..., 0], y + bend[..., 1]
    warp = cv.GaussianBlur(fibers, (1, 19), 3.2)
    weft = cv.GaussianBlur(fibers, (17, 1), 2.9)
    warp = cv.remap(warp, u, v, cv.INTER_CUBIC, borderMode=cv.BORDER_WRAP)
    weft = cv.remap(weft, u, v, cv.INTER_CUBIC, borderMode=cv.BORDER_WRAP)
    ridge = value + 1.6 * (value - cv.GaussianBlur(value, (0, 0), 2.4))
    exposed = 0.5 + 0.45 * np.tanh(ridge)
    stitch = 2.36 * (warp * exposed + weft * (1 - exposed)) + 0.49 * fibers
    lift = np.tanh(3.6 * ridge + 0.56 * stitch)
    twill = np.cos(np.pi * 0.5 * (u + v) + 0.58 * stitch)
    edge = np.exp(-np.square((abs(ridge) - 0.52 + 0.048 * stitch) / 0.19))
    raised = 0.49 * ridge + 0.27 * lift + 0.73 * (edge - 0.20)
    # The sRGB texture stores a relative reflectance. Its linear average
    # is held fixed, so lower mip levels preserve the original dye.
    reflectance = 1 + 0.305 * raised + 0.14 * stitch + 0.075 * twill * lift
    linear = 0.22 * np.clip(reflectance, 0.21, 2.35)
    return np.rint(255 * (1.055 * linear ** (1 / 2.4) - 0.055)).astype(np.uint8)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("--output", type=Path, default=TARGET)
    args = parser.parse_args()
    result = weave(unwrap(samples(args.video)))
    saved = cv.imwrite(str(args.output), result, [cv.IMWRITE_JPEG_QUALITY, 94, cv.IMWRITE_JPEG_OPTIMIZE, 1])
    if not saved:
        raise OSError(args.output)


if __name__ == "__main__":
    main()
