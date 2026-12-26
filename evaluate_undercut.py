"""How well does the undercut model foresee duels of races it has not seen?

    python evaluate_undercut.py

Every race is judged by a model that only knows earlier races. Compared with it: always saying how
often an undercut has worked so far, and looking at the gap alone. It also counts the undercuts in
simulated races, to see whether the simulator treats them like the real world does.
"""

import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from strategy.undercut import chance, duels, fit, reach
from tools.build_site import tables

FIRST = 20  # races to learn from before the first test


def walk(d: pd.DataFrame) -> pd.DataFrame:
    out = []
    for race in sorted(d.race_id.unique()):
        past, now = d[d.race_id < race], d[d.race_id == race]
        if past.race_id.nunique() < FIRST:
            continue
        model = chance(fit(past.gap, past.wait, past.won), now.gap, now.wait)
        gap = chance(fit(past.gap, np.ones(len(past)), past.won), now.gap, 1)
        out.append(now.assign(model=model, gap_only=gap, always=(past.won.sum() + 1) / (len(past) + 2)))
    return pd.concat(out, ignore_index=True)


def loss(p, won):
    return -np.log(np.where(won, p, 1 - p))


def by_race(values, race, rounds=4000):
    """A 95 % interval for the mean, drawing whole races, because duels of one race are alike."""
    groups, rng = [values[race == r] for r in np.unique(race)], np.random.default_rng(0)
    sums, sizes = np.array([g.sum() for g in groups]), np.array([len(g) for g in groups])
    pick = rng.integers(len(groups), size=(rounds, len(groups)))
    return [round(float(q), 3) for q in np.quantile(sums[pick].sum(1) / sizes[pick].sum(1), [0.025, 0.975])]


def simulated() -> pd.DataFrame:
    """The duels in 60 simulated runs of every dry race on the website."""
    files = [f for f in sorted(Path("web/data").glob("20*.json")) if json.loads(f.read_text())["wet"] < 0.05]
    run = lambda f: (
        subprocess.run(["node", "tools/duels.mjs", str(f)], text=True, capture_output=True, check=True).stdout
    )
    with ThreadPoolExecutor(4) as pool:
        lines = "".join(pool.map(run, files)).split()
    return pd.DataFrame([[float(v) for v in line.split(",")] for line in lines], columns=["gap", "wait", "won"])


def side_by_side(real: pd.DataFrame, simulated: pd.DataFrame) -> list:
    """How often undercuts worked in both worlds, for the same gaps and answers."""
    out = []
    for waits, (a, b) in {"1": (1, 1), "2 to 3": (2, 3), "4 to 10": (4, 10)}.items():
        for low, high in ((0, 1), (1, 2), (2, 3.5), (3.5, 5)):
            r, s = (t[(t.gap > low) & (t.gap <= high) & t.wait.between(a, b)] for t in (real, simulated))
            out.append(
                {
                    "answer_after": waits,
                    "gap": [low, high],
                    "real": round(float(r.won.mean()), 2),
                    "duels": len(r),
                    "simulated": round(float(s.won.mean()), 2),
                }
            )
    return out


def by_answer(cells: list) -> list:
    """The same, over all gaps. The simulated share is weighted like the real duels."""
    out = []
    for waits in dict.fromkeys(c["answer_after"] for c in cells):
        mine = [c for c in cells if c["answer_after"] == waits]
        count = sum(c["duels"] for c in mine)
        out.append(
            {
                "answer_after": waits,
                "duels": count,
                **{k: round(sum(c[k] * c["duels"] for c in mine) / count, 2) for k in ("real", "simulated")},
            }
        )
    return out


if __name__ == "__main__":
    d = duels(tables()[2])
    t = walk(d)
    won, race = t.won.values, t.race_id.values
    result = {
        "duels": len(d),
        "races": int(d.race_id.nunique()),
        "worked": round(float(d.won.mean()), 3),
        "tested": len(t),
        "tested_races": int(t.race_id.nunique()),
    }
    for name in ("model", "gap_only", "always"):
        p = t[name].values
        result[name] = {
            "loss": round(float(loss(p, won).mean()), 3),
            "right": round(float(((p > 0.5) == won).mean()), 3),
        }
        if name != "model":
            result[name]["model_better_by"] = by_race(loss(p, won) - loss(t.model.values, won), race)
    steps = pd.cut(t.model, [0, 0.2, 0.4, 0.6, 0.8, 1])
    result["said_and_happened"] = [
        {"said": round(float(g.model.mean()), 2), "happened": round(float(g.won.mean()), 2), "duels": len(g)}
        for _, g in t.groupby(steps, observed=True)
    ]
    w = fit(d.gap, d.wait, d.won)
    result["weights"] = [round(float(v), 4) for v in w]
    rng, races = np.random.default_rng(0), [g for _, g in d.groupby("race_id")]
    many = []
    for _ in range(1000):
        s = pd.concat([races[i] for i in rng.integers(len(races), size=len(races))])
        many.append(reach(fit(s.gap, s.wait, s.won), np.arange(1, 6)))
    low, high = np.quantile(many, [0.025, 0.975], axis=0)
    result["even_chance_from"] = [
        {
            "laps_until_the_answer": k + 1,
            "seconds": round(float(reach(w, k + 1)), 1),
            "low": round(float(low[k]), 1),
            "high": round(float(high[k]), 1),
        }
        for k in range(5)
    ]
    result["simulator"] = side_by_side(d, simulated())
    result["simulator_by_answer"] = by_answer(result["simulator"])
    Path("results/undercut.json").write_text(json.dumps(result, indent=1) + "\n")
    print(json.dumps(result))
