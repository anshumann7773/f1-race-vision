"""Tests the strategy simulator on past races. For every race it knows only the races before it.

python evaluate_strategy.py        writes results/strategy.json, takes a few minutes
"""

import json
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).parent
sys.path.insert(0, str(ROOT))
from race.before import grid_baseline
from race.data import load_laps
from race.live import GAPS, ORDER, LiveModel, states
from race.score import calibration_table, compare, measure
from strategy.export import Knowledge, anchored, length_and_base, replay
from strategy.tyres import TyreModel, clean
from tools.build_site import tables

FIRST = 202401  # one season of tyre data to learn from before the first test


def node(script: str, lines: list, *options) -> list:
    """Runs one of the simulation scripts on all processors and returns its answers."""

    def run(part):
        return subprocess.run(
            ["node", str(ROOT / "tools" / script), *map(str, options)],
            input="\n".join(part),
            text=True,
            capture_output=True,
            check=True,
        ).stdout

    with ThreadPoolExecutor() as pool:
        return [json.loads(x) for x in "".join(pool.map(run, [lines[i::4] for i in range(4)])).splitlines()]


def prepare(job):
    laps, before, race_id = job
    know = Knowledge(laps, before, race_id)
    race = anchored(know.race(race_id, *length_and_base(laps, race_id)))
    return race, replay(know, race, laps, race_id)


def before_race(races, before, results):
    rows = [
        (x["id"], d["name"], d["win"], d["podium"], d["place"], d["stops"], d["stopShares"])
        for x in node("simulate.mjs", [json.dumps(r) for r, _ in races], 3000)
        for d in x["result"]
    ]
    t = pd.DataFrame(rows, columns=["race_id", "driver", "sim", "sim_podium", "sim_place", "stops", "shares"])
    t = t.merge(before[["race_id", "driver", "win", "podium", "finish", "grid", "retired"]], on=["race_id", "driver"])
    t["sim"] = (t.sim + 0.001) / (1 + 0.001 * t.groupby("race_id").driver.transform("size"))  # never say never
    grid = grid_baseline(results, FIRST)
    t = t.merge(before.loc[grid.index, ["race_id", "driver"]].assign(grid_win=grid), on=["race_id", "driver"])
    won, podium = t.finish == 1, t.finish <= 3
    ended = t[~t.retired].copy()
    by = ended.groupby("race_id")
    off = lambda column: float((by[column].rank(method="first") - by.finish.rank()).abs().mean())
    out = {
        name: measure(t[c], won, t.race_id)
        for name, c in (("simulator", "sim"), ("ranking model", "win"), ("grid", "grid_win"))
    }
    out["simulator_against_grid"] = compare(t.sim, t.grid_win, won, t.race_id)
    out["podium_brier"] = {
        "simulator": float(((t.sim_podium - podium) ** 2).mean()),
        "ranking model": float(((t.podium - podium) ** 2).mean()),
    }
    out["places_off"] = {
        "simulator": off("sim_place"),
        "ranking model": float((by.win.rank(ascending=False, method="first") - by.finish.rank()).abs().mean()),
        "grid": off("grid"),
    }
    out["calibration"] = calibration_table(t.sim, won)
    return out, t


def stops_check(t, laps):
    """How well the learned pit walls behave like the real ones, in dry races."""
    wet = laps.groupby("race_id").wet.mean()
    red = laps[laps.neutral == "RED"].race_id.unique()
    real = laps.groupby(["race_id", "driver"]).pits.sum().rename("real").reset_index()
    t = t[~t.retired & ~t.race_id.isin(red) & t.race_id.map(wet).lt(0.02)].merge(real, on=["race_id", "driver"])
    guess = t.shares.map(np.argmax)
    usual = {
        i: laps[(laps.race_id < i)].groupby(["race_id", "driver"]).pits.sum().mode().iloc[0] for i in t.race_id.unique()
    }
    return {
        "cars": len(t),
        "average": {"simulated": float(t.stops.mean()), "real": float(t.real.mean())},
        "right_number": float((guess == t.real).mean()),
        "always_the_usual": float((t.race_id.map(usual) == t.real).mean()),
    }


def during_race(races, laps, before, results):
    lines = [json.dumps({"race": r, "laps": l}) for r, l in races]
    names = {r["id"]: [d["name"] for d in r["drivers"]] for r, _ in races}
    rows = [
        (x["id"], c["lap"], n, p)
        for x in node("simulate_live.mjs", lines, 800, 5)
        for c in x["chances"]
        for n, p in zip(names[x["id"]], c["win"])
    ]
    simulated = pd.DataFrame(rows, columns=["race_id", "lap", "driver", "sim"])
    old = states(load_laps(results), before[before.race_id < 202301])
    now = states(laps[["race_id", "driver", "lap", "position"]].assign(elapsed=laps.end), before)
    now = now[now.race_id >= FIRST].copy()
    now["order"], now["gaps"] = LiveModel(ORDER).fit(old).chance(now), LiveModel(GAPS).fit(old).chance(now)
    t = now.merge(simulated, on=["race_id", "lap", "driver"])
    whole = t.groupby(["race_id", "lap"])
    t["sim"] = (t.sim + 0.001) / whole.sim.transform(lambda s: (s + 0.001).sum())
    t["win"] = t.win / whole.win.transform("sum")
    t["both"] = (t.sim + t.gaps) / 2
    won = t[t.finish == 1]
    phase = won.lap * 5 // won.total
    out = {}
    for name, c in (
        ("chances from before the race", "win"),
        ("model, running order only", "order"),
        ("model, order and gaps", "gaps"),
        ("simulator", "sim"),
        ("simulator and model", "both"),
    ):
        loss = -np.log(won[c].clip(1e-4))
        out[name] = {
            "log_loss": float(loss.groupby(won.race_id).mean().mean()),
            "phases": [float(x) for x in loss.groupby(phase).mean()],
        }
    return {"races": int(t.race_id.nunique()), "models": out, "calibration": calibration_table(t.both, t.finish == 1)}


def tyre_check(laps):
    """Lap times after at least eight laps on a tyre, from the first five laps on it."""
    t, rows = clean(laps), []
    for season in (2024, 2025, 2026):
        past, now = t[t.season < season], t[t.season == season].sort_values("lap").copy()
        if not len(now):
            continue
        now["tyres"], now["nothing"] = TyreModel().fit(past).predict(now), 0.0
        # The usual rule of thumb: every compound loses a fixed time per lap, everywhere.
        simple = {}
        for c, g in past.groupby("compound"):
            k = g.race_id.astype(str) + g.driver + g.stint.astype(str)
            a, y = g.age - g.age.groupby(k).transform("mean"), g.y - g.y.groupby(k).transform("mean")
            simple[c] = float((a * y).sum() / (a * a).sum())
        now["simple"] = now.age * now.compound.map(simple)
        stint = [now.race_id, now.driver, now.stint]
        count = now.groupby(stint).cumcount()
        for name in ("tyres", "simple", "nothing"):
            error = now.y - now[name]
            level = error.where(count < 5).groupby(stint).transform("mean")
            rows.append((season, name, float((error - level)[count >= 8].abs().mean()), int((count >= 8).sum())))
    table = pd.DataFrame(rows, columns=["season", "model", "error", "laps"])
    mean = table.groupby("model")[["error", "laps"]].apply(lambda g: float(np.average(g.error, weights=g.laps)))
    return {"laps": int(table[table.model == "tyres"].laps.sum()), "error_percent": mean.to_dict()}


if __name__ == "__main__":
    results, before, laps = tables()
    ids = sorted(i for i in laps.race_id.unique() if i >= FIRST)
    with ProcessPoolExecutor() as pool:
        races = list(pool.map(prepare, [(laps, before, i) for i in ids]))
    ahead, table = before_race(races, before, results)
    out = {
        "races": len(ids),
        "before_race": ahead,
        "stops": stops_check(table, laps),
        "during_race": during_race(races, laps, before, results),
        "tyres": tyre_check(laps),
    }
    (ROOT / "results" / "strategy.json").write_text(json.dumps(out, indent=1))
    for name in ("simulator", "ranking model", "grid"):
        print(f"{name:15}", {k: round(v, 3) for k, v in ahead[name].items()})
    print({k: ahead[k] for k in ("places_off", "podium_brier", "simulator_against_grid")})
    print(out["stops"], out["tyres"])
    for name, m in out["during_race"]["models"].items():
        print(f"{name:32} {m['log_loss']:.3f}", [round(x, 2) for x in m["phases"]])
