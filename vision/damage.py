"""Makes a clear photo look like a video camera's picture: far away, blurred, compressed or dark.

The free photos of the 2026 cars are sharp and large. In a video the same car is often small and
smeared by its speed. The camera learns from both and is tested on both.
"""

import io

import numpy as np
from PIL import Image

from vision.detect import crop

# width: of the car in pixels, blur: length of the smear as a share of the car, quality: of the JPEG
TESTS = {
    "120 pixels wide": {"width": 120},
    "60 pixels wide": {"width": 60},
    "35 pixels wide": {"width": 35},
    "blurred a little": {"width": 300, "blur": 0.06},
    "blurred a lot": {"width": 300, "blur": 0.12},
    "compressed": {"width": 120, "quality": 25},
    "dark": {"width": 200, "light": 0.3},
    "all together, like in a video": {"width": 110, "blur": 0.05, "quality": 35},
}


def smear(picture: np.ndarray, length: int) -> np.ndarray:
    """What a car does to its picture while the shutter is open: every row is averaged sideways."""
    if length < 2:
        return picture
    total = np.cumsum(np.pad(picture.astype(np.uint32), ((0, 0), (length, 0), (0, 0)), "edge"), axis=1)
    return ((total[:, length:] - total[:, :-length]) / length).astype(np.uint8)


def damaged(
    picture: Image.Image, box, rng, width: float, blur: float = 0, quality: int = 0, light: float = 1
) -> np.ndarray:
    """The car cut out of a picture that was made worse, in the size the network wants."""
    x1, y1, x2, y2 = box
    dx, dy = 0.15 * (x2 - x1), 0.15 * (y2 - y1)
    left, top, right, bottom = (
        max(0, x1 - dx),
        max(0, y1 - dy),
        min(picture.width, x2 + dx),
        min(picture.height, y2 + dy),
    )
    scale = min(1, width / (x2 - x1))
    size = max(8, round((right - left) * scale)), max(8, round((bottom - top) * scale))
    seen = np.asarray(
        picture.resize(size, Image.BOX if scale < 0.5 else Image.BILINEAR, box=(left, top, right, bottom))
    )
    seen = smear(seen, round(blur * (x2 - x1) * scale))
    if light != 1:
        seen = np.clip(seen * light + rng.normal(0, 7, seen.shape), 0, 255).astype(np.uint8)
    seen = Image.fromarray(seen)
    if quality:
        file = io.BytesIO()
        seen.save(file, "JPEG", quality=quality)
        seen = Image.open(file)
    wide, high = seen.width / (right - left), seen.height / (bottom - top)
    return crop(seen, ((x1 - left) * wide, (y1 - top) * high, (x2 - left) * wide, (y2 - top) * high))


def by_chance(rng) -> dict:
    """Settings for one training picture. Each kind of damage comes in a bit more than half of them."""
    return {
        "width": float(np.exp(rng.uniform(np.log(30), np.log(350)))),
        "blur": rng.uniform(0, 0.14) * (rng.random() < 0.6),
        "quality": int(rng.uniform(20, 70)) * (rng.random() < 0.6),
        "light": rng.uniform(0.25, 1.3),
    }
