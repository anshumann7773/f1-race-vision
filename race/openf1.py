"""Downloads tyres, pit stops, laps, flags and weather from OpenF1 (all races since 2023).

python -m race.openf1            about 30 minutes, because the service allows 30 requests a minute
python -m race.openf1 practice   the laps and tyres of every practice and sprint, more than an hour
"""

import gzip
import json
import sys
import time
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from .data import DATA

TABLES = ("drivers", "laps", "stints", "pit", "race_control", "weather", "starting_grid", "position")
FOLDER = DATA / "openf1"
PAUSE = 2.1


def ask(table: str, **query):
    request = Request(f"https://api.openf1.org/v1/{table}?{urlencode(query)}", headers={"User-Agent": "f1-race-vision"})
    for wait in (5, 20, 60, None):
        time.sleep(PAUSE)
        try:
            return json.load(urlopen(request, timeout=60))
        except HTTPError as error:
            if error.code == 404:  # the service answers "nothing found" this way
                return []
            if wait is None or error.code not in (429, 500, 502, 503):
                raise
            time.sleep(wait)


def save(path, rows):
    part = path.with_suffix(".part")
    with gzip.open(part, "wt") as file:
        json.dump(rows, file)
    part.rename(path)


def load(session: int, table: str) -> list:
    with gzip.open(FOLDER / f"{session}_{table}.json.gz", "rt") as file:
        return json.load(file)


def sessions() -> list:
    with gzip.open(FOLDER / "sessions.json.gz", "rt") as file:
        return json.load(file)


def download(years=(2023, 2024, 2025, 2026)):
    FOLDER.mkdir(parents=True, exist_ok=True)
    races = [s for year in years for s in ask("sessions", year=year, session_name="Race") if not s.get("is_cancelled")]
    save(FOLDER / "sessions.json.gz", races)
    for number, race in enumerate(races, 1):
        for table in TABLES:
            path = FOLDER / f"{race['session_key']}_{table}.json.gz"
            if not path.exists():
                save(path, ask(table, session_key=race["session_key"]))
        print(f"{number}/{len(races)} {race['year']} {race['circuit_short_name']}", flush=True)


def download_practice(years=(2023, 2024, 2025, 2026)):
    """Everything on track before the race that can show how fast a car is over many laps."""
    names = ("Practice 1", "Practice 2", "Practice 3", "Sprint")
    runs = [
        s
        for year in years
        for s in ask("sessions", year=year)
        if s["session_name"] in names and not s.get("is_cancelled")
    ]
    save(FOLDER / "practice.json.gz", runs)
    for number, run in enumerate(runs, 1):
        for table in ("laps", "stints"):
            path = FOLDER / f"{run['session_key']}_{table}.json.gz"
            if not path.exists():
                save(path, ask(table, session_key=run["session_key"]))
        print(f"{number}/{len(runs)} {run['year']} {run['circuit_short_name']} {run['session_name']}", flush=True)


if __name__ == "__main__":
    download_practice() if "practice" in sys.argv else download()
