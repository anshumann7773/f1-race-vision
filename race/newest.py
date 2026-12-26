"""Adds the races that are newer than the downloaded results file, from the Jolpica service."""

import json
import time
from urllib.request import Request, urlopen

import pandas as pd

from .data import DATA, SUCCESSOR, reached_the_flag

API = "https://api.jolpi.ca/ergast/f1"


def ask(path: str, offset: int = 0) -> list:
    time.sleep(0.5)
    request = Request(f"{API}/{path}.json?limit=100&offset={offset}", headers={"User-Agent": "f1-race-vision"})
    return json.load(urlopen(request, timeout=30))["MRData"]["RaceTable"]["Races"]


def race_rows(race: dict) -> list:
    return [
        {
            "season": int(race["season"]),
            "round": int(race["round"]),
            "race": race["raceName"],
            "date": race["date"],
            "circuit": race["Circuit"]["circuitId"],
            "driver": r["Driver"]["driverId"],
            "code": r["Driver"].get("code"),
            "team": SUCCESSOR.get(*[r["Constructor"]["constructorId"]] * 2),
            "grid": int(r["grid"]) or len(race["Results"]),
            "finish": int(r["position"]),
            "laps": int(r["laps"]),
            "points": float(r["points"]),
            "retired": not reached_the_flag(r["status"]),
            "started": r["status"] != "Did not start",
        }
        for r in race["Results"]
    ]


def add_newest(results: pd.DataFrame) -> pd.DataFrame:
    """Keeps what it has downloaded in data/newest.json."""
    path = DATA / "newest.json"
    rows = json.loads(path.read_text()) if path.exists() else []
    have = set(results.race_id) | {r["season"] * 100 + r["round"] for r in rows}
    last = race_rows(ask("current/last/results")[0])
    season, final = last[0]["season"], last[0]["round"]
    for number in range(1, final + 1):
        if season * 100 + number not in have:
            rows += race_rows(ask(f"{season}/{number}/results")[0])
    path.write_text(json.dumps(rows))
    if not rows:
        return results
    new = pd.DataFrame(rows)
    new["race_id"] = new.season * 100 + new["round"]
    new = new[~new.race_id.isin(results.race_id)]
    return pd.concat([results, new], ignore_index=True).sort_values(["race_id", "finish"], ignore_index=True)
