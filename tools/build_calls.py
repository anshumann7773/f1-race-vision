"""Writes web/data/calls.json: what every real strategy of the dry races was worth,
compared with the strategies the others used in the same race.

    python tools/build_calls.py        after tools/build_site.py, takes about 20 minutes

It also asks two questions about the result, in results/calls.json: do drivers with a good strategy
really finish further ahead than expected, and do some teams choose better strategies than others?
"""

import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).parent.parent
DATA = ROOT / "web" / "data"


def replay(file: Path) -> list:
    out = subprocess.run(
        ["node", str(ROOT / "tools" / "pit_walls.mjs"), str(file)], text=True, capture_output=True, check=True
    )
    return [json.loads(line) for line in out.stdout.splitlines()]


def within(t: pd.DataFrame, column: str) -> pd.Series:
    """The value against the average of the same race, so that easy races don't count more."""
    return t[column] - t.groupby("race")[column].transform("mean")


def slope(t: pd.DataFrame, rounds: int = 2000) -> dict:
    """Places really won against the expected order, for every place the strategy was worth."""
    x, y = within(t, "gain"), within(t, "really")
    fit = lambda k: float((x.iloc[k] * y.iloc[k]).sum() / (x.iloc[k] ** 2).sum())
    rows, rng = [np.flatnonzero(t.race == r) for r in t.race.unique()], np.random.default_rng(0)
    many = [fit(np.concatenate([rows[i] for i in rng.integers(len(rows), size=len(rows))])) for _ in range(rounds)]
    return {
        "places_per_place": fit(np.arange(len(t))),
        "low": float(np.quantile(many, 0.025)),
        "high": float(np.quantile(many, 0.975)),
    }


def teams(t: pd.DataFrame, rounds: int = 1000) -> dict:
    """How far the teams are apart, and how often that happens when the names are shuffled within each race."""
    t, rng = t.assign(value=within(t, "gain")), np.random.default_rng(0)
    apart = lambda names: float(t.value.groupby(names).mean().std())
    groups = [np.flatnonzero(t.race == r) for r in t.race.unique()]
    now, names, chance = apart(t.team.values), t.team.values, 0
    for _ in range(rounds):
        mixed = names.copy()
        for g in groups:
            mixed[g] = names[rng.permutation(g)]
        chance += apart(mixed) >= now
    return {"apart": now, "chance_if_all_equal": chance / rounds}


if __name__ == "__main__":
    sites = {f: json.loads(f.read_text()) for f in sorted(DATA.glob("20*.json"))}
    files = [f for f, s in sites.items() if s["wet"] < 0.05 and sum(p is not None for p in s["plans"]) > 5]
    with ThreadPoolExecutor(4) as pool:
        replays = list(pool.map(replay, files))
    out, rows = {}, []
    for file, cars in zip(files, replays):
        race = sites[file]["race"]
        number = {d["code"]: i for i, d in enumerate(race["drivers"])}
        ahead = {
            code: k
            for k, code in enumerate(
                sorted((c["driver"] for c in cars), key=lambda c: race["drivers"][number[c]]["finish"])
            )
        }
        usual = {c["driver"]: k for k, c in enumerate(sorted(cars, key=lambda c: c["others"]))}
        out[race["id"]] = [[number[c["driver"]], round(c["others"] - c["real"], 2), c["best"]] for c in cars]
        rows += [
            {
                "race": race["id"],
                "team": c["team"],
                "gain": c["others"] - c["real"],
                "really": usual[c["driver"]] - ahead[c["driver"]],
            }
            for c in cars
        ]
    (DATA / "calls.json").write_text(json.dumps(out, separators=(",", ":")))
    t = pd.DataFrame(rows)
    found = {
        "races": len(out),
        "strategies": len(t),
        "against_the_real_result": slope(t),
        "teams": {str(year): teams(g.reset_index(drop=True)) for year, g in t.groupby(t.race // 100)},
    }
    (ROOT / "results" / "calls.json").write_text(json.dumps(found, indent=1))
    print(json.dumps(found, indent=1))
