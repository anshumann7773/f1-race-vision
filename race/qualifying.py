"""Qualifying times: how far each driver was behind the fastest, in percent of the lap time."""

import json

import numpy as np
import pandas as pd

from .data import DATA, LAPS, _driver_names, fetch
from .newest import ask


def seconds(text) -> float:
    if not isinstance(text, str) or ":" not in text:
        return np.nan
    minutes, rest = text.split(":")
    return 60 * int(minutes) + float(rest)


def load_times(results: pd.DataFrame) -> pd.DataFrame:
    """race_id, driver, q1, q2, q3 in seconds. NaN where a driver set no time."""
    old, races, numbered = (
        pd.read_parquet(fetch(f"{LAPS}/{name}.parquet", f"{name}.parquet"))
        for name in ("qualifying", "races", "results")
    )
    races = races[["raceId", "year", "round"]].astype(int).set_index("raceId")
    race_of = races.year * 100 + races["round"]
    old = pd.DataFrame(
        {
            "race_id": old.raceId.astype(int).map(race_of),
            "driver": old.driverId.astype(int).map(_driver_names(numbered, race_of, results)),
            **{q: old[q].map(seconds) for q in ("q1", "q2", "q3")},
        }
    )
    path = DATA / "qualifying.json"
    new = json.loads(path.read_text()) if path.exists() else []
    have = set(old.race_id) | {r["race_id"] for r in new}
    for race_id in sorted(set(results.race_id[results.race_id > 202400]) - have):
        for race in ask(f"{race_id // 100}/{race_id % 100}/qualifying"):
            new += [
                {
                    "race_id": int(race_id),
                    "driver": r["Driver"]["driverId"],
                    **{q: r.get(q.upper()) for q in ("q1", "q2", "q3")},
                }
                for r in race["QualifyingResults"]
            ]
        path.write_text(json.dumps(new))
    new = pd.DataFrame(new)
    for q in ("q1", "q2", "q3"):
        new[q] = new[q].map(seconds)
    return pd.concat([old[old.driver.notna()], new], ignore_index=True)


def add_gaps(results: pd.DataFrame) -> pd.DataFrame:
    """Adds the column gap. NaN for drivers without a time."""
    gap = gaps(load_times(results))
    gap = gap[~gap.index.duplicated()]
    return results.assign(gap=gap.reindex(pd.MultiIndex.from_frame(results[["race_id", "driver"]])).values)


def gaps(times: pd.DataFrame) -> pd.Series:
    """Percent behind pole, by (race_id, driver). Drivers are compared in the last part that both
    took part in, because the track gets faster from part to part."""
    t = times.set_index(["race_id", "driver"])
    best = t.groupby("race_id").transform("min")
    behind = 100 * (t / best - 1)
    gap = behind.q3.fillna(behind.q2).fillna(behind.q1)
    return gap.clip(0, 6)
