"""Puts sample photos on the camera page and writes the page with all photo credits.

python tools/build_samples.py        needs the photos of vision.photos
"""

import html
import json
import random
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))
from race.data import DATA
from vision.learn import plain
from vision.photos import CARS_2026

SAMPLES = ROOT / "web" / "samples"
CHOSEN = ROOT / "tools" / "samples.txt"  # one photo name per line, chosen by eye
SEEN = ROOT / "tools" / "seen.json"  # what the camera page found in the first photo, shown before anything is loaded


def author(photo: dict) -> str:
    return plain(html.unescape(photo["author"])) or "unknown"


def samples(photos: dict):
    names = (
        CHOSEN.read_text().split() if CHOSEN.exists() else random.Random(1).sample(sorted(photos), min(12, len(photos)))
    )
    SAMPLES.mkdir(exist_ok=True)
    (SAMPLES / "small").mkdir(exist_ok=True)
    for old in SAMPLES.rglob("*.jpg"):
        old.unlink()
    rows = []
    for name in names:
        photo, picture = photos[name], Image.open(DATA / "photos" / name).convert("RGB")
        picture.thumbnail((1600, 1600))
        picture.save(SAMPLES / name, quality=82)
        picture.thumbnail((360, 360))
        picture.save(SAMPLES / "small" / name, quality=80)
        team = CARS_2026[photo["team"]][0]
        rows.append(
            {
                "file": name,
                "alt": f"{team}, {photo['driver']}" if photo["driver"] else team,
                "author": author(photo),
                "licence": photo["licence"],
                "page": photo["page"],
            }
        )
    seen = json.loads(SEEN.read_text()) if SEEN.exists() else {}
    for row in rows:
        if row["file"] in seen:
            row["seen"] = seen[row["file"]]
    (SAMPLES / "samples.json").write_text(json.dumps(rows, indent=1, ensure_ascii=False))
    return rows


def credits(photos: dict, shown: set):
    def line(p):
        title = html.escape(p["file"].rsplit(".", 1)[0])
        return f'<li><a href="{html.escape(p["page"])}">{title}</a> by {html.escape(author(p))}, {html.escape(p["licence"])}</li>'

    first = "\n".join(line(p) for n, p in photos.items() if n in shown)
    rest = "\n".join(line(p) for n, p in photos.items() if n not in shown)
    (ROOT / "web" / "credits.html").write_text(f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Undercut: photo credits</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<header class="top plain-top"><a class="brand" href="./">Undercut</a></header>
<main class="page">
<h1>Photo credits</h1>
<p>All photos come from Wikimedia Commons. Thank you to everyone who took and shared them. The photos on the camera page were made smaller and are under the same licences as the originals.</p>
<h2>Shown on the camera page</h2>
<ul>
{first}
</ul>
<h2>Used to teach the camera the teams and drivers</h2>
<ul>
{rest}
</ul>
</main>
</body>
</html>
""")


if __name__ == "__main__":
    photos = {
        p["name"]: p
        for p in json.loads((DATA / "photos" / "photos.json").read_text())
        if (DATA / "photos" / p["name"]).exists()
    }
    rows = samples(photos)
    credits(photos, {r["file"] for r in rows})
    print(f"{len(rows)} samples, {len(photos)} credits")
