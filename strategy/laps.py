"""Brings the raw OpenF1 tables of a race into one table: one row per driver and lap."""

import numpy as np
import pandas as pd

from race.openf1 import FOLDER, load, sessions

DRY = ["SOFT", "MEDIUM", "HARD"]
CIRCUITS = {  # OpenF1's short names -> the names used in the results
    "Sakhir": "bahrain",
    "Jeddah": "jeddah",
    "Melbourne": "albert_park",
    "Baku": "baku",
    "Miami": "miami",
    "Monte Carlo": "monaco",
    "Catalunya": "catalunya",
    "Montreal": "villeneuve",
    "Spielberg": "red_bull_ring",
    "Silverstone": "silverstone",
    "Hungaroring": "hungaroring",
    "Spa-Francorchamps": "spa",
    "Zandvoort": "zandvoort",
    "Monza": "monza",
    "Singapore": "marina_bay",
    "Suzuka": "suzuka",
    "Lusail": "losail",
    "Austin": "americas",
    "Mexico City": "rodriguez",
    "Interlagos": "interlagos",
    "Las Vegas": "vegas",
    "Yas Marina Circuit": "yas_marina",
    "Shanghai": "shanghai",
    "Imola": "imola",
    "Madring": "madring",
    "Madrid": "madring",
    "Sepang": "sepang",
}


def complete(session: int) -> bool:
    return (FOLDER / f"{session}_position.json.gz").exists()


def tyre_changes(laps: pd.DataFrame) -> tuple[pd.Series, pd.Series]:
    """Whether new tyres went on at the end of each lap, and a number for every set of tyres.

    OpenF1 also begins a new stint when a car only drives through the pit lane, for a penalty or
    behind the safety car. The tyres are then the same kind and just one or two laps older."""
    car = laps.groupby("driver_number")
    last = laps.lap_number == car.lap_number.transform("max")
    same = (car.compound.shift(-1) == laps.compound) & (car.age.shift(-1) - laps.age).isin([1, 2])
    pits = (car.stint.shift(-1) != laps.stint) & ~same & ~last
    return pits, 1 + pits.groupby(laps.driver_number).shift(1, fill_value=False).groupby(laps.driver_number).cumsum()


def race_laps(session: dict, results: pd.DataFrame) -> pd.DataFrame:
    """Columns: driver, lap, time, end (seconds since the start), position, compound, age, stint,
    pits (a stop at the end of this lap), out (first lap after a stop), neutral, wet, track_temp."""
    key = session["session_key"]
    laps = pd.DataFrame(load(key, "laps"))
    laps = laps.sort_values(["driver_number", "lap_number"]).drop_duplicates(["driver_number", "lap_number"])
    start = pd.to_datetime(laps.date_start, format="ISO8601", utc=True)
    zero = start[laps.lap_number == 1].min()
    laps["begin"] = (start - zero).dt.total_seconds()
    next_begin = laps.groupby("driver_number").begin.shift(-1)
    laps["time"] = laps.lap_duration.fillna(next_begin - laps.begin)
    laps["end"] = (laps.begin + laps.time).fillna(next_begin)

    laps = laps[laps.end.notna()].copy()  # some lists end with a lap that was never driven

    laps["compound"], laps["age"], laps["stint"] = None, np.nan, 0
    for s in load(key, "stints"):
        if s["lap_start"] is None or s["lap_end"] is None:
            continue
        rows = (laps.driver_number == s["driver_number"]) & laps.lap_number.between(s["lap_start"], s["lap_end"])
        laps.loc[rows, "compound"] = s["compound"]
        laps.loc[rows, "age"] = (s["tyre_age_at_start"] or 0) + laps.lap_number[rows] - s["lap_start"]
        laps.loc[rows, "stint"] = s["stint_number"]

    laps["pits"], laps["stint"] = tyre_changes(laps)
    laps["out"] = laps.groupby("driver_number").pits.shift(1, fill_value=False)
    laps["neutral"] = _neutral(key, laps, zero)

    weather = pd.DataFrame(load(key, "weather"))
    if len(weather):
        at = (pd.to_datetime(weather.date, format="ISO8601", utc=True) - zero).dt.total_seconds()
        laps["track_temp"] = np.interp(laps.begin.fillna(0), at, weather.track_temperature)
        laps["wet"] = np.interp(laps.begin.fillna(0), at, weather.rainfall) > 0
    laps["wet"] = laps.get("wet", False) | laps.compound.isin(["INTERMEDIATE", "WET"])

    codes = {d["driver_number"]: d["name_acronym"] for d in load(key, "drivers")}
    laps["code"] = laps.driver_number.map(codes)
    race = results[results.race_id == race_id_of(session, results)]
    laps = laps.merge(race[["code", "driver", "team", "grid", "finish", "race_id", "season", "circuit"]], on="code")
    laps = laps.rename(columns={"lap_number": "lap"}).sort_values(["lap", "end"])
    laps["position"] = laps.groupby("lap").end.rank(method="first")
    keep = [
        "race_id",
        "season",
        "circuit",
        "driver",
        "code",
        "team",
        "grid",
        "finish",
        "lap",
        "time",
        "begin",
        "end",
        "position",
        "compound",
        "age",
        "stint",
        "pits",
        "out",
        "neutral",
        "wet",
        "track_temp",
    ]
    return laps.reindex(columns=keep).reset_index(drop=True)


def _neutral(key, laps, zero):
    """'SC', 'VSC' or 'RED' if any part of the lap was driven under it, otherwise ''."""
    state, periods = None, []
    for m in sorted(load(key, "race_control"), key=lambda m: m["date"]):
        text, at = (m["message"] or "").upper(), (pd.Timestamp(m["date"]) - zero).total_seconds()
        new = None
        if "VIRTUAL SAFETY CAR DEPLOYED" in text or text.startswith("VSC DEPLOYED"):
            new = "VSC"
        elif "SAFETY CAR DEPLOYED" in text:
            new = "SC"
        elif m["flag"] == "RED":
            new = "RED"
        ends = (
            "SAFETY CAR IN THIS LAP" in text
            or "SAFETY CAR ENDING" in text
            or "VSC ENDING" in text
            or (m["flag"] in ("GREEN", "CLEAR") and m["scope"] == "Track")
            or "RESUME" in text
        )
        if state and (new or ends):
            periods.append((*state, at))
            state = None
        if new:
            state = (new, at)
    if state:
        periods.append((*state, np.inf))
    out = pd.Series("", laps.index)
    for name, begin, end in periods:
        inside = (laps.begin < end) & (laps.end > begin)
        out[inside & (out != "RED")] = name
    return out


def race_id_of(session: dict, results: pd.DataFrame) -> int:
    """The results use the local date, OpenF1 the time in UTC. They differ by a day at most."""
    day = pd.Timestamp(session["date_start"][:10])
    dates = results.drop_duplicates("race_id").set_index("race_id").date
    apart = (pd.to_datetime(dates) - day).abs()
    if apart.min() > pd.Timedelta(days=1):
        raise ValueError(f"no result for {session['circuit_short_name']} {day.date()}")
    return int(apart.idxmin())


def all_laps(results: pd.DataFrame) -> pd.DataFrame:
    """Miami 2025 drops out here: OpenF1 lost its first half, so nothing says when the race began."""
    done = [s for s in sessions() if complete(s["session_key"])]
    return pd.concat([race_laps(s, results) for s in done], ignore_index=True)
