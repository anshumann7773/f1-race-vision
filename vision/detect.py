"""Finds the racing cars in a picture and describes each one as numbers.

Both networks are used as they are, without training. D-FINE was trained on everyday pictures. It
takes a Formula 1 car for a car in some pictures and for a motorcycle in others (open wheels), so
the two classes count as one here.
"""
from urllib.request import urlretrieve

import numpy as np
import onnxruntime
from PIL import Image

from race.data import DATA

HUB = "https://huggingface.co/onnx-community"
FILES = {  # pinned to one version, so that the results stay the same
    "detector": f"{HUB}/dfine_s_obj2coco-ONNX/resolve/f69c4ca98cba7ca58aa15b3d4600867808fecf1b/onnx/model.onnx",
    "features": f"{HUB}/dinov2-small/resolve/8b1f705a3a7f6f062f6bdd21986c1583d3ef105d/onnx/model.onnx",
}
CAR, MOTORCYCLE = 2, 3
SIDE = 640          # the detector sees the picture as a square of this size
WIDE, HIGH = 280, 168  # the crop of a car, in multiples of 14
MEAN, SPREAD = np.array([0.485, 0.456, 0.406], np.float32), np.array([0.229, 0.224, 0.225], np.float32)


def network(name: str, threads: int = 0):
    """threads: 0 means all processors."""
    path = DATA / "models" / f"{name}.onnx"
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        part = path.with_suffix(".part")
        urlretrieve(FILES[name], part)
        part.rename(path)
    fast = [p for p in ("CUDAExecutionProvider", "CoreMLExecutionProvider") if p in onnxruntime.get_available_providers()]
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = threads
    return onnxruntime.InferenceSession(str(path), options, providers=[*fast, "CPUExecutionProvider"])


def separate(boxes: np.ndarray, scores: np.ndarray, same: float = 0.6, inside: float = 0.85) -> list:
    """Keeps the surest of the boxes that lie on the same car. A box that lies almost completely
    inside a surer one, or around it, is a part of that car. Returns the indices."""
    keep, area = [], np.prod(boxes[:, 2:] - boxes[:, :2], axis=1)
    for i in np.argsort(-scores):
        low, high = np.maximum(boxes[i, :2], boxes[keep, :2]), np.minimum(boxes[i, 2:], boxes[keep, 2:])
        shared = np.clip(high - low, 0, None).prod(1)
        alone = (shared / (area[i] + area[keep] - shared) <= same) & (shared / np.minimum(area[i], area[keep]) <= inside)
        if alone.all():
            keep.append(int(i))
    return keep


class Detector:
    def __init__(self, least: float = 0.15, threads: int = 0):
        self.net, self.least = network("detector", threads), least

    def __call__(self, picture: Image.Image):
        """Returns (boxes in pixels as x1, y1, x2, y2, scores), the surest first."""
        x = np.asarray(picture.convert("RGB").resize((SIDE, SIDE), Image.BILINEAR), np.float32) / 255
        logits, boxes = self.net.run(None, {"pixel_values": x.transpose(2, 0, 1)[None]})
        score = 1 / (1 + np.exp(-logits[0][:, [CAR, MOTORCYCLE]].max(1)))
        sure = score > self.least
        middle, size = boxes[0][sure, :2], boxes[0][sure, 2:]
        boxes = np.concatenate([middle - size / 2, middle + size / 2], 1).clip(0, 1) * [*picture.size, *picture.size]
        keep = separate(boxes, score[sure])
        return boxes[keep], score[sure][keep]


def crop(picture: Image.Image, box) -> np.ndarray:
    """The car with a small margin, always in the same size."""
    x1, y1, x2, y2 = box
    dx, dy = 0.04 * (x2 - x1), 0.04 * (y2 - y1)
    box = (max(0, x1 - dx), max(0, y1 - dy), min(picture.width, x2 + dx), min(picture.height, y2 + dy))
    small = picture.convert("RGB").resize((WIDE, HIGH), Image.BILINEAR, box=box)
    return np.asarray(small)


class Features:
    """DINOv2: a network that learned to describe pictures without any labels."""

    def __init__(self, threads: int = 0):
        self.net = network("features", threads)

    def __call__(self, crops: list) -> np.ndarray:
        x = (np.stack(crops).astype(np.float32) / 255 - MEAN) / SPREAD
        out = self.net.run(None, {"pixel_values": x.transpose(0, 3, 1, 2)})[0]
        both = np.concatenate([out[:, 0], out[:, 1:].mean(1)], 1)
        return both / np.linalg.norm(both, axis=1, keepdims=True)
