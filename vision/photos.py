"""Collects freely licensed photos of the cars from Wikimedia Commons, with their credits.

python -m vision.photos 200        downloads 200 of them; Wikimedia limits how fast
"""

import gzip
import json
import random
import sys
import time
from collections import Counter
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

API = "https://commons.wikimedia.org/w/api.php?"
AGENT = {
    "User-Agent": "f1-race-vision/0.1 (https://github.com/anshumann7773/f1-race-vision) python-urllib",
    "Accept-Encoding": "gzip",
}


def get(url: str, tries: int = 200) -> bytes:
    """Waits as long as the server asks to. It is shared by everyone, so slow is fine."""
    for attempt in range(tries):
        try:
            answer = urlopen(Request(url, headers=AGENT), timeout=60)
            body = answer.read()
            return gzip.decompress(body) if answer.headers.get("Content-Encoding") == "gzip" else body
        except HTTPError as error:
            if error.code not in (429, 503) or attempt == tries - 1:
                raise
            time.sleep(int(error.headers.get("retry-after") or 20) + 1)


def ask(**query) -> dict:
    return json.loads(get(API + urlencode({"format": "json", "formatversion": 2, "action": "query", **query})))


def members(category: str, depth: int = 2, seen=None) -> list:
    """All photos of a category and of the categories below it."""
    seen = set() if seen is None else seen
    if category in seen:
        return []
    seen.add(category)
    photos, more = [], {}
    while True:
        answer = ask(list="categorymembers", cmtitle=f"Category:{category}", cmlimit=500, cmtype="file|subcat", **more)
        for m in answer["query"]["categorymembers"]:
            name = m["title"].split(":", 1)[1]
            if m["ns"] == 14 and depth > 0:
                photos += members(name, depth - 1, seen)
            elif m["ns"] == 6 and name.lower().endswith((".jpg", ".jpeg", ".png")):
                photos.append(name)
        if "continue" not in answer:
            return photos
        more = answer["continue"]


CARS_2026 = {
    "alpine": ("Alpine A526", ["Franco Colapinto", "Pierre Gasly"]),
    "aston_martin": ("Aston Martin AMR26", ["Fernando Alonso", "Lance Stroll"]),
    "audi": ("Audi R26", ["Gabriel Bortoleto", "Nico Hülkenberg"]),
    "cadillac": ("Cadillac MAC-26", ["Sergio Pérez", "Valtteri Bottas"]),
    "ferrari": ("Ferrari SF-26", ["Charles Leclerc", "Lewis Hamilton"]),
    "haas": ("Haas VF-26", ["Esteban Ocon", "Oliver Bearman"]),
    "mclaren": ("McLaren MCL40", ["Lando Norris", "Oscar Piastri"]),
    "mercedes": ("Mercedes-AMG F1 W17 E Performance", ["Andrea Kimi Antonelli", "George Russell"]),
    "rb": ("RB VCARB 03", ["Arvid Lindblad", "Liam Lawson", "Yuki Tsunoda"]),
    "red_bull": ("Red Bull RB22", ["Max Verstappen", "Isack Hadjar", "Liam Lawson"]),
    "williams": ("Williams FW48", ["Alexander Albon", "Carlos Sainz"]),
}
FREE = ("cc by", "cc-by", "cc0", "public domain", "pdm")


def driver_of(category: str) -> str:
    return category.rsplit(" of ", 1)[1] if " of " in category else ""


def list_photos() -> list:
    """[{file, team, driver, width, height, url, author, licence, page}]"""
    found = {}
    for team, (car, _) in CARS_2026.items():
        subs = ask(list="categorymembers", cmtitle=f"Category:{car}", cmlimit=200, cmtype="subcat")
        for category in [m["title"].split(":", 1)[1] for m in subs["query"]["categorymembers"]] + [car]:
            if "mock" in category:
                continue
            for name in members(category, 0 if category == car else 1):
                found.setdefault(name, {"file": name, "team": team, "driver": driver_of(category)})
        print(team, len(found), flush=True)
    names = list(found)
    for i in range(0, len(names), 50):
        answer = ask(
            prop="imageinfo",
            iiprop="url|size|extmetadata",
            iiurlwidth=960,
            titles="|".join("File:" + n for n in names[i : i + 50]),
        )
        for page in answer["query"]["pages"]:
            photo, info = found.get(page["title"].split(":", 1)[1]), page.get("imageinfo")
            if photo is None or not info:
                continue
            info, meta = info[0], info[0]["extmetadata"]
            photo.update(
                url=info.get("thumburl", info["url"]).split("?")[0].replace("//thumb.", "//upload."),
                page=info["descriptionurl"],
                width=info["width"],
                height=info["height"],
                licence=meta.get("LicenseShortName", {}).get("value", ""),
                author=meta.get("Artist", {}).get("value", ""),
            )
    return [p for p in found.values() if p.get("licence", "").lower().startswith(FREE)]


def varied(photos: list) -> list:
    """The order to download in: teams, drivers and photographers take turns, so that a part of the
    photos is already a good mixture."""
    photos = random.Random(0).sample(photos, len(photos))
    teams, drivers, authors, out = Counter(), Counter(), Counter(), []
    while photos:
        best = min(
            photos, key=lambda p: (teams[p["team"]], drivers[p["team"], p["driver"]], authors[p["team"], p["author"]])
        )
        photos.remove(best)
        out.append(best)
        teams[best["team"]] += 1
        drivers[best["team"], best["driver"]] += 1
        authors[best["team"], best["author"]] += 1
    return out


def download(folder, most: int):
    folder.mkdir(parents=True, exist_ok=True)
    index = folder / "photos.json"
    photos = json.loads(index.read_text()) if index.exists() else list_photos()
    for number, photo in enumerate(photos):
        photo["name"] = f"{photo['team']}_{number:04d}.jpg"
    index.write_text(json.dumps(photos, indent=1, ensure_ascii=False))
    for number, photo in enumerate(varied(photos)[:most], 1):
        path = folder / photo["name"]
        if not path.exists():
            path.write_bytes(get(photo["url"]))
            time.sleep(3)
        if number % 20 == 0:
            print(f"{number}/{len(photos)}", flush=True)


if __name__ == "__main__":
    from race.data import DATA

    download(DATA / "photos", int(sys.argv[1]) if len(sys.argv) > 1 else 378)
