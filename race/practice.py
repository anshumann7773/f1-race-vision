"""How fast every car was over many laps in practice and in the sprint, before the race.

Qualifying shows one fast lap. Teams also practise the race itself, with a full tank and many laps
on the same tyres. Those laps are compared here, corrected for tyre, tyre age and session.
"""

import gzip
import json

import numpy as np
import pandas as pd

from .openf1 import FOLDER, load, sessions


def practice_sessions() -> list:
    with gzip.open(FOLDER / "practice.json.gz", "rt") as file:
        return json.load(file)


def long_runs(session: dict, least: int = 5) -> pd.DataFrame:
    """The laps in the middle of long stints: number, seconds, tyre, age."""
    laps, stints = pd.DataFrame(load(session["session_key"], "laps")), load(session["session_key"], "stints")
    if not len(laps) or not stints:
        return pd.DataFrame()
    rows = []
    laps = laps[laps.lap_duration.notna()]
    for s in stints:
        if not s.get("lap_start") or not s.get("lap_end"):
            continue
        t = laps[
            (laps.driver_number == s["driver_number"])
            & (laps.lap_number > s["lap_start"])
            & (laps.lap_number < s["lap_end"])
        ]
        t = t[~t.is_pit_out_lap.astype(bool)]
        if len(t) < least:
            continue
        # A run over many laps is slower than one fast lap, and all its laps are much alike.
        quiet = t[t.lap_duration < 1.02 * t.lap_duration.median()]
        if len(quiet) >= least:
            rows.append(
                pd.DataFrame(
                    {
                        "number": s["driver_number"],
                        "seconds": quiet.lap_duration,
                        "tyre": s.get("compound") or "UNKNOWN",
                        "age": quiet.lap_number - s["lap_start"] + (s.get("tyre_age_at_start") or 0),
                        "stint": s["stint_number"],
                    }
                )
            )
    if not rows:
        return pd.DataFrame()
    return pd.concat(rows).assign(session=session["session_name"])


def weekend_pace(runs: pd.DataFrame, ridge: float = 6.0) -> pd.Series:
    """Percent slower than the average car, by car number. The ridge pulls cars with few laps to 0."""
    runs = runs.reset_index(drop=True)
    y = np.log(runs.seconds.astype(float)) * 100
    y = (y - y.groupby(runs.session).transform("median")).values
    car, session = pd.get_dummies(runs.number, dtype=float), pd.get_dummies(runs.session, dtype=float)
    tyre = pd.get_dummies(runs.session + runs.tyre, dtype=float)
    x = np.hstack([car, session, tyre, runs[["age"]].values / 10.0])
    pull = np.r_[np.full(car.shape[1], ridge), np.full(session.shape[1], 0.01), np.full(tyre.shape[1], 3.0), 0.1]
    weight = np.ones(len(y))
    for _ in range(5):  # laps in traffic count less
        w = np.linalg.solve((x * weight[:, None]).T @ x + np.diag(pull), (x * weight[:, None]).T @ y)
        off = np.abs(y - x @ w)
        weight = 1 / np.maximum(1, off / (1.5 * np.median(off) + 1e-9))
    return pd.Series(w[: car.shape[1]], car.columns)


def practice_pace(results: pd.DataFrame) -> pd.Series:
    """Percent slower than the average car, by (race_id, driver), for every weekend with data."""
    from strategy.laps import race_id_of

    runs = {}
    for s in practice_sessions():
        runs.setdefault(s["meeting_key"], []).append(s)
    out = {}
    for race in sessions():
        try:
            parts = [long_runs(s) for s in runs.get(race["meeting_key"], [])]
            people = {d["driver_number"]: d["name_acronym"] for d in load(race["session_key"], "drivers")}
        except FileNotFoundError:
            continue
        parts = [p for p in parts if len(p)]
        if not parts:
            continue
        race_id = race_id_of(race, results)
        names = results[results.race_id == race_id].set_index("code").driver
        for number, pace in weekend_pace(pd.concat(parts)).items():
            if people.get(number) in names.index:
                out[race_id, names[people[number]]] = pace
    return pd.Series(out)
