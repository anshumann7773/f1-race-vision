"""Downloads past race results and lap times and brings them into one shape."""

from pathlib import Path
from urllib.request import urlretrieve

import pandas as pd

DATA = Path(__file__).parent.parent / "data"
RESULTS = "https://huggingface.co/datasets/EduDevCommons/formula1-race-results/resolve/main/f1_results.csv"
LAPS = "https://huggingface.co/datasets/open-data-benchmarks/formula1-world-championship-history/resolve/main/data"

# A team that was sold keeps its factory and people, so it keeps its history here too.
SUCCESSOR = {
    "force_india": "aston_martin",
    "racing_point": "aston_martin",
    "toro_rosso": "rb",
    "alphatauri": "rb",
    "sauber": "audi",
    "alfa": "audi",
    "lotus_f1": "alpine",
    "renault": "alpine",
    "virgin": "manor",
    "marussia": "manor",
    "lotus_racing": "caterham",
}


def fetch(url: str, name: str) -> Path:
    path = DATA / name
    if not path.exists():
        DATA.mkdir(exist_ok=True)
        part = path.with_suffix(".part")
        urlretrieve(url, part)
        part.rename(path)
    return path


def reached_the_flag(status: str) -> bool:
    """True for cars that were a few laps behind at the end, too: "Lapped", "+1 Lap", "+2 Laps"."""
    return status in ("Finished", "Lapped") or status.startswith("+")


def load_results(first_season: int = 2006) -> pd.DataFrame:
    """One row per driver and race, in the order the races were held."""
    raw = pd.read_csv(fetch(RESULTS, "f1_results.csv"), low_memory=False)
    raw = raw[raw.season >= first_season]
    table = pd.DataFrame(
        {
            "season": raw.season,
            "round": raw["round"].astype(int),
            "race": raw.race_name,
            "date": raw.race_date,
            "circuit": raw.circuit_id,
            "driver": raw.driver_id,
            "code": raw.driver_code,
            "team": raw.constructor_id.replace(SUCCESSOR),
            "grid": raw.grid.fillna(0).astype(int),
            "finish": raw.position.astype(int),
            "laps": raw.laps.fillna(0).astype(int),
            "points": raw.points,
            "retired": ~raw.status.map(reached_the_flag),
            "started": raw.status != "Did not start",
        }
    )
    # Grid 0 means a start from the pit lane, behind everyone else.
    size = table.groupby(["season", "round"]).driver.transform("size")
    table["grid"] = table.grid.where(table.grid > 0, size)
    table["race_id"] = table.season * 100 + table["round"]
    return table.sort_values(["race_id", "finish"], ignore_index=True)


def load_laps(results: pd.DataFrame) -> pd.DataFrame:
    """Position and total time of every driver after every lap, 2006 to 2024."""
    laps, races, numbered = (
        pd.read_parquet(fetch(f"{LAPS}/{name}.parquet", f"{name}.parquet"))
        for name in ("lap_times", "races", "results")
    )
    races = races[["raceId", "year", "round"]].astype(int)
    races["race_id"] = races.year * 100 + races["round"]
    race_of = races.set_index("raceId").race_id

    names = _driver_names(numbered, race_of, results)
    laps = laps[["raceId", "driverId", "lap", "position", "milliseconds"]].astype(int)
    laps["race_id"] = laps.raceId.map(race_of)
    laps["driver"] = laps.driverId.map(names)
    laps = laps[laps.race_id.isin(results.race_id) & laps.driver.notna()]
    laps = laps.sort_values(["race_id", "driver", "lap"], ignore_index=True)
    laps["elapsed"] = laps.groupby(["race_id", "driver"]).milliseconds.cumsum() / 1000
    return laps[["race_id", "driver", "lap", "position", "elapsed"]]


def _driver_names(numbered, race_of, results) -> dict:
    """The lap table knows drivers only by number. The finishing order gives their names."""
    numbered = numbered[["raceId", "driverId", "positionOrder"]].astype(int)
    numbered["race_id"] = numbered.raceId.map(race_of)
    both = numbered.merge(results, left_on=["race_id", "positionOrder"], right_on=["race_id", "finish"])
    votes = both.groupby(["driverId", "driver"]).size().reset_index(name="votes")
    votes["share"] = votes.votes / votes.groupby("driverId").votes.transform("sum")
    best = votes.sort_values("votes").groupby("driverId").tail(1)
    unclear = best[best.share < 0.6]
    if len(unclear):
        raise ValueError(f"cannot tell who these drivers are:\n{unclear}")
    if best.driver.duplicated().any():
        raise ValueError("two driver numbers have the same name")
    return dict(zip(best.driverId, best.driver))
