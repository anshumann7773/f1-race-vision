"""How well must the camera tell the two drivers of a team apart to follow a real race?

Replays the official lap times of 2022 to 2024 as if a camera at the finish line had seen every car
and always recognised its team, but the driver only sometimes.
"""

import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))
from race.data import load_laps, load_results
from vision.line import Passing, Standings


def replay(race, laps, cue=0.5, miss=0.0, seed=0):
    """Share of passings given to the right driver, judged after the race.
    cue: how often the camera is right about which of the two drivers it is (0.5 = a guess).
    miss: share of the passings that the camera does not see."""
    race = race.sort_values("grid")
    team = dict(zip(race.driver, race.team))
    mates = race.groupby("team").driver.apply(list)
    rng, table, truth = np.random.default_rng(seed), Standings(team), {}
    for r in laps.sort_values("elapsed").itertuples():
        if rng.random() < miss:
            continue
        seen = {
            n: cue if (n == r.driver) == right else 1 - cue
            for right in [rng.random() < cue]
            for n in mates[team[r.driver]]
        }
        table.add(Passing(0, team[r.driver], 1, r.elapsed), seen)
        truth[team[r.driver], r.elapsed] = r.driver
    given = {(team[n], t): n for n, times in table.times.items() for t in times if t is not None}
    return np.mean([given.get(key) == name for key, name in truth.items()])


def run(job):
    cue, miss = job
    results = load_results(2022)
    share = np.array(
        [replay(results[results.race_id == i], g, cue, miss) for i, g in load_laps(results).groupby("race_id")]
    )
    return {
        "cue": cue,
        "missed": miss,
        "races": len(share),
        "mean": float(share.mean()),
        "median": float(np.median(share)),
        "worst": float(share.min()),
    }


if __name__ == "__main__":
    jobs = [(0.5, 0), (0.6, 0), (0.7, 0), (0.8, 0), (0.9, 0), (0.7, 0.05), (0.8, 0.05), (0.9, 0.05)]
    with ProcessPoolExecutor() as pool:
        out = list(pool.map(run, jobs))
    for row in out:
        print({k: round(v, 3) for k, v in row.items()})
    (ROOT / "results" / "standings.json").write_text(json.dumps(out, indent=1))
