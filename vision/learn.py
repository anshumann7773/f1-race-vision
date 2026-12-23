"""Teaches the camera the teams and drivers of 2026 from freely licensed photos.

    python -m vision.photos      downloads the photos (slow, because Wikimedia limits downloads)
    python -m vision.learn       writes web/models/camera.json and results/camera.json, a few minutes

Only the last step is trained: a linear layer on top of SigLIP 2's description of each car. That needs
few pictures and no graphics card. The test is strict: a photographer's pictures are named by a
layer that has never seen any picture of that photographer, so no race and no camera is known to it.
"""
import base64
import io
import json
import pickle
import re
from collections import Counter
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps
from sklearn.linear_model import LogisticRegression

from race.data import DATA, fetch
from vision.detect import FILES, Detector, Features, crop, network
from vision.photos import CARS_2026

ROOT = Path(__file__).parent.parent
STREET = "https://huggingface.co/datasets/detection-datasets/coco/resolve/main/data/val-00000-of-00002-c4f2e391ee4aba11.parquet"
DRIVERS = {  # Wikimedia's names -> the names in the results
    "Charles Leclerc": "leclerc", "Lewis Hamilton": "hamilton", "Lando Norris": "norris", "Oscar Piastri": "piastri",
    "Andrea Kimi Antonelli": "antonelli", "George Russell": "russell", "Max Verstappen": "max_verstappen",
    "Isack Hadjar": "hadjar", "Liam Lawson": "lawson", "Yuki Tsunoda": "tsunoda", "Arvid Lindblad": "arvid_lindblad",
    "Fernando Alonso": "alonso", "Lance Stroll": "stroll", "Pierre Gasly": "gasly", "Franco Colapinto": "colapinto",
    "Alexander Albon": "albon", "Carlos Sainz, Jr.": "sainz", "Nico Hülkenberg": "hulkenberg", "Gabriel Bortoleto": "bortoleto",
    "Esteban Ocon": "ocon", "Oliver Bearman": "bearman", "Sergio Pérez": "perez", "Valtteri Bottas": "bottas",
}
HOLD = 0.1  # how strongly the layer is held back from fitting single pictures


def plain(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub("<[^>]+>", "", text)).strip()


def main_car(picture: Image.Image, detector) -> list | None:
    """The box of the car the photo is about: large, and found with some certainty."""
    boxes, scores = detector(picture)
    if not len(boxes):
        return None
    area = np.prod(boxes[:, 2:] - boxes[:, :2], axis=1) / (picture.width * picture.height)
    best = np.argmax(np.sqrt(area) * scores)
    return boxes[best].tolist() if area[best] > 0.01 and scores[best] > 0.3 else None


def describe(pictures: list) -> list:
    """[(description, description of the mirrored crop, box) or None] for each picture."""
    detector, features, out = Detector(threads=1), Features(threads=1), []
    for picture in pictures:
        picture = ImageOps.exif_transpose(Image.open(picture)).convert("RGB")
        box = main_car(picture, detector)
        if box is None:
            out.append(None)
            continue
        small = crop(picture, box)
        out.append((*features([small, small[:, ::-1]]), box))
    return out


def street_pictures(count: int = 240) -> list:
    """Everyday pictures with cars and motorcycles (COCO), as examples of what is no racing car."""
    import pyarrow.parquet as parquet
    pictures = []
    for part in parquet.ParquetFile(fetch(STREET, "street.parquet")).iter_batches(100, columns=["image", "objects"]):
        for row in part.to_pylist():
            sizes = [(x2 - x1) * (y2 - y1) for (x1, y1, x2, y2), kind in zip(row["objects"]["bbox"], row["objects"]["category"]) if kind in (2, 3, 5, 7)]
            if max(sizes, default=0) > 9000:
                pictures.append(io.BytesIO(row["image"]["bytes"]))
            if len(pictures) == count:
                return pictures
    return pictures


def corrected(photos: list) -> list:
    """The photos with the team of their largest car, without those that show none well."""
    lines = (Path(__file__).parent / "corrections.txt").read_text().splitlines()
    right = {file: team for team, file in (line.split("\t") for line in lines if line and line[0] != "#")}
    photos = [p | {"team": right[p["file"]], "driver": ""} if p["file"] in right else p for p in photos]
    return [p for p in photos if p["team"] != "-"]


def all_descriptions() -> tuple:
    """Each picture is described once and then kept in data/descriptions.pkl."""
    photos = json.loads((DATA / "photos" / "photos.json").read_text())
    photos = corrected([p for p in photos if (DATA / "photos" / p["name"]).exists()])
    path = DATA / "descriptions.pkl"
    known = pickle.loads(path.read_bytes()) if path.exists() else {}
    jobs = {p["name"]: DATA / "photos" / p["name"] for p in photos if p["name"] not in known}
    if "street 0" not in known:
        jobs |= {f"street {i}": picture for i, picture in enumerate(street_pictures())}
    names = list(jobs)
    if names:  # downloaded here once, not by four processes at the same time
        network("detector"), network("features")
    with ProcessPoolExecutor(4) as pool:
        for i, part in enumerate(pool.map(describe, [[jobs[n] for n in names[k::4]] for k in range(4)])):
            known |= zip(names[i::4], part)
    path.write_bytes(pickle.dumps(known))
    return photos, [known[p["name"]] for p in photos], [f for n, f in known.items() if n.startswith("street") and f]


def layer(x, y):
    return LogisticRegression(alpha=HOLD, max_iter=3000, class_weight="balanced").fit(x, y)


def cross_check(x, mirrored, y, group) -> np.ndarray:
    """Chances for every picture from a layer that saw no picture of the same photographer.
    Small photographers are put together, so that there are at most ten rounds."""
    count = Counter(group)
    large = [g for g, _ in count.most_common(9)]
    fold = np.array([large.index(g) if g in large else 9 for g in group])
    names = np.unique(y)
    out = np.full((len(y), len(names)), np.nan)
    for f in np.unique(fold):
        train = fold != f
        if len(np.unique(y[train])) < 2:
            continue
        model = layer(np.concatenate([x[train], mirrored[train]]), np.tile(y[train], 2))
        out[np.ix_(fold == f, np.searchsorted(names, model.classes_))] = model.predict_proba(x[fold == f])
    return np.nan_to_num(out)


def export(model) -> dict:
    w, b = model.coef_, model.intercept_
    if len(w) == 1:  # with two classes scikit-learn keeps only one row
        w, b = np.vstack([-w / 2, w / 2]), np.array([-b[0] / 2, b[0] / 2])
    return {"names": model.classes_.tolist(), "b": b.round(5).tolist(), "w": base64.b64encode(w.astype("<f4").tobytes()).decode()}


def main():
    photos, found, street = all_descriptions()
    seen = [(p, f) for p, f in zip(photos, found) if f]
    x = np.array([f[0] for _, f in seen] + [f[0] for f in street])
    mirrored = np.array([f[1] for _, f in seen] + [f[1] for f in street])
    team = np.array([p["team"] for p, _ in seen] + ["other"] * len(street))
    driver = np.array([DRIVERS.get(p["driver"], "") for p, _ in seen] + [""] * len(street))
    group = np.array([plain(p["author"]) for p, _ in seen] + [f"street {i % 9}" for i in range(len(street))])

    names, chance = np.unique(team), cross_check(x, mirrored, team, group)
    guess, cars = names[chance.argmax(1)], team != "other"
    wrong = Counter((t, g) for t, g in zip(team, guess) if t != g)
    out = {"photos": len(photos), "car_found": len(seen), "photographers": len({plain(p["author"]) for p, _ in seen}),
           "team_right": float((guess == team)[cars].mean()), "street_called_racing": float((guess != "other")[~cars].mean()),
           "per_team": {t: {"photos": int((team == t).sum()), "right": float((guess == team)[team == t].mean())} for t in names},
           "mix_ups": [[*k, n] for k, n in wrong.most_common(12)], "drivers": {}}

    heads = {}
    for t in CARS_2026:
        here = (team == t) & (driver != "")
        if len(np.unique(driver[here])) < 2 or min(Counter(driver[here]).values()) < 3:
            continue
        # A mirrored car has a mirrored number, so mirrored pictures are left out here.
        c = cross_check(x[here], x[here], driver[here], group[here])
        right = np.unique(driver[here])[c.argmax(1)] == driver[here]
        out["drivers"][t] = {"photos": int(here.sum()), "right": float(right.mean()), "most_common": max(Counter(driver[here]).values()) / int(here.sum())}
        # With fewer photos a good result can be luck. Without a layer, the page calls both equally likely.
        if here.sum() >= 20 and out["drivers"][t]["right"] > out["drivers"][t]["most_common"] + 0.1:
            heads[t] = export(layer(x[here], driver[here]))
    total = sum(d["photos"] for d in out["drivers"].values()) or 1
    out["driver_right"] = sum(d["right"] * d["photos"] for d in out["drivers"].values()) / total

    # The browser uses the same files. The 16-bit versions would be smaller, but they give wrong
    # numbers on Apple's graphics chips, without any error (checked in Chromium on a Mac).
    camera = {"detector": FILES["detector"], "features": FILES["features"],
              "heads": {"team": export(layer(np.concatenate([x, mirrored]), np.tile(team, 2))), "drivers": heads}}
    (ROOT / "web" / "models").mkdir(exist_ok=True)
    (ROOT / "web" / "models" / "camera.json").write_text(json.dumps(camera))
    (ROOT / "results" / "camera.json").write_text(json.dumps(out, indent=1))
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
