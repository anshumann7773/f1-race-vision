"""Puts everything the simulator needs for one race into one dictionary, learned from earlier races."""

import json
import subprocess
from pathlib import Path

import numpy as np
import pandas as pd

from race.features import NAMES

from . import events
from .laps import DRY
from .tyres import TyreModel, clean


class Knowledge:
    """What could be known before the race `race_id`: nothing from that race or later ones."""

    def __init__(self, laps: pd.DataFrame, before: pd.DataFrame, race_id: int):
        self.laps, self.before = laps[laps.race_id < race_id], before
        dry = clean(self.laps)
        self.tyres = TyreModel().fit(dry)
        rest = dry.y - self.tyres.predict(dry)
        self.pace = rest.groupby([dry.race_id, dry.driver]).mean()
        self.pace -= self.pace.groupby("race_id").transform("median")
        self.pits = events.pit_table(self.laps, self.tyres)
        self.net = events.fit_pits(self.pits)
        self.passing = events.fit_passing(events.passing_table(self.laps, self.tyres, self.pace))
        self._fit_pace()

    def _fit_pace(self, ridge: float = 20.0):
        """Predicts a driver's race pace from what is known before the race."""
        t = self.before.set_index(["race_id", "driver"])[NAMES + ["strength"]].join(
            self.pace.rename("pace"), how="inner"
        )
        x = t.drop(columns="pace").values
        self.mean, self.scale = x.mean(0), x.std(0) + 1e-9
        x = (x - self.mean) / self.scale
        y = t.pace.clip(-3, 3).values
        self.level = y.mean()
        self.w = np.linalg.solve(x.T @ x + ridge * np.eye(x.shape[1]), x.T @ (y - self.level))
        error = y - self.level - x @ self.w
        self.form = float(1.4826 * np.median(np.abs(error)))  # how much a day can differ
        self.retire = float(
            (self.before.retired & self.before.started)[self.before.season >= self.laps.season.min()].mean()
        )

    def race(self, race_id: int, total: int, base: float) -> dict:
        now = self.before[self.before.race_id == race_id].sort_values("grid", kind="stable")
        circuit, season = now.circuit.iloc[0], int(now.season.iloc[0])
        pace = self.level + (now[NAMES + ["strength"]].values - self.mean) / self.scale @ self.w
        p = self.passing
        return {
            "id": int(race_id),
            "name": now.race.iloc[0],
            "circuit": circuit,
            "total": int(total),
            "base": round(float(base), 3),
            "form": round(self.form, 3),
            "noise": round(self.tyres.noise, 3),
            "tyres": self.tyres.curves(circuit=circuit, season=season),
            "pit": events.pit_loss(self.laps, circuit),
            "passing": {
                "base": float(p["base"] + p["circuit"].get(circuit, 0) + p["season"].get(season, 0)),
                "faster": float(p["faster"]),
                "gap": float(p["gap"]),
            },
            "neutral": events.safety_cars(self.laps, circuit),
            "start": events.first_tyre(self.laps, circuit),
            "nets": {"pit": self.net.export(), "next": events.next_tyre(self.pits)},
            "expect": now.win.round(4).tolist(),
            "drivers": [
                {
                    "name": r.driver,
                    "code": r.code,
                    "team": r.team,
                    "grid": i + 1,
                    "pace": round(float(v), 3),
                    "retire": round(0.5 * self.retire + 0.5 * (2 - r.driver_finishes - r.team_finishes) / 2, 4),
                }
                for i, (r, v) in enumerate(zip(now.itertuples(), pace))
            ],
        }


def anchored(race: dict) -> dict:
    """Adjusts the paces until the simulator agrees with the ranking model (anchor in web/sim.js)."""
    script = Path(__file__).parent.parent / "tools" / "anchor.mjs"
    return json.loads(
        subprocess.run(["node", script], input=json.dumps(race), text=True, capture_output=True, check=True).stdout
    )


def length_and_base(laps: pd.DataFrame, race_id: int):
    """Number of laps and the normal lap time. The number is fixed before the race, and the lap time
    only sets the scale of everything, so neither gives the result away."""
    t = laps[(laps.race_id == race_id) & (laps.neutral == "") & ~laps.pits & ~laps.out]
    return int(laps[laps.race_id == race_id].lap.max()), float(t.time.median())


def replay(know: Knowledge, race: dict, laps: pd.DataFrame, race_id: int, prior_laps: float = 6.0) -> list:
    """What really happened, lap by lap: [{state, cars: [[driver, gap, tyre, age, stops, used, pace]]}].

    pace is what one would believe after this lap: the forecast from before the race counts like
    `prior_laps` laps, and every clean lap driven since then adds one."""
    index = {d["name"]: i for i, d in enumerate(race["drivers"])}
    t = laps[(laps.race_id == race_id) & laps.driver.isin(index)].copy()
    dry = clean(t)
    dry["rest"] = dry.y - know.tyres.predict(dry) if len(dry) else 0.0
    dry["rest"] -= dry.groupby("lap").rest.transform("median")
    middle = np.median([d["pace"] for d in race["drivers"]])
    rest = {(r.driver, r.lap): r.rest + middle for r in dry.itertuples()}

    total = {n: (race["drivers"][i]["pace"] * prior_laps, prior_laps) for n, i in index.items()}
    used, stops, out = dict.fromkeys(index, 0), dict.fromkeys(index, 0), []
    for lap, cars in t.sort_values(["lap", "end"]).groupby("lap"):
        rows, first = [], cars.end.min()
        for r in cars.itertuples():
            if (r.driver, lap) in rest:
                s, n = total[r.driver]
                total[r.driver] = (s * 0.97 + np.clip(rest[r.driver, lap], -3, 3), n * 0.97 + 1)
            tyre = DRY.index(r.compound) if r.compound in DRY else 3
            used[r.driver] |= 1 << tyre
            stops[r.driver] += bool(r.pits)
            s, n = total[r.driver]
            rows.append(
                [
                    index[r.driver],
                    round(float(r.end - first), 2),
                    tyre,
                    int(r.age) if r.age == r.age else 0,
                    stops[r.driver],
                    used[r.driver],
                    round(s / n, 3),
                    int(r.pits),
                ]
            )
        out.append({"state": cars.neutral.mode().iloc[0], "cars": rows})
    return out
