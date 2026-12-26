import json
import math
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
import torch

from strategy.events import PitNet, fit_passing, pit_facts
from strategy.tyres import TyreModel

ROOT = Path(__file__).parent.parent


def invented_laps(races=8, seed=0):
    """Drivers with a known pace on tyres that wear in a known way."""
    rng, rows = np.random.default_rng(seed), []
    wear = {"SOFT": 0.9, "MEDIUM": 0.6, "HARD": 0.4}
    for race in range(races):
        for driver in range(12):
            first, stop = rng.choice(list(wear)), rng.integers(12, 38)
            second = rng.choice([c for c in wear if c != first])
            for lap in range(2, 51):
                tyre, age = (first, lap) if lap <= stop else (second, lap - stop)
                y = 0.1 * driver + wear[tyre] * age / 10 - 3 * lap / 50 + rng.normal(0, 0.2)
                rows.append(
                    dict(
                        race_id=202301 + race,
                        season=2023,
                        circuit=f"c{race % 4}",
                        driver=f"d{driver}",
                        lap=lap,
                        total=50,
                        compound=tyre,
                        age=age,
                        close=0.0,
                        y=y,
                    )
                )
    return pd.DataFrame(rows)


def test_tyre_model_separates_wear_from_fuel_and_driver():
    curves = TyreModel().fit(invented_laps()).curves()
    at_20 = {c: curves[c][1] * 2 + curves[c][2] * 4 for c in ("SOFT", "MEDIUM", "HARD")}
    assert at_20["SOFT"] - at_20["MEDIUM"] == pytest.approx(0.6, abs=0.12)
    assert at_20["MEDIUM"] - at_20["HARD"] == pytest.approx(0.4, abs=0.12)
    assert curves["fuel"] == pytest.approx(-3, abs=0.4)


def test_a_new_track_gets_the_general_curve():
    model = TyreModel().fit(invented_laps())
    assert model.curves(circuit="never seen") == model.curves()


def test_passing_gets_likelier_with_more_speed():
    rng = np.random.default_rng(0)
    faster, gap = rng.normal(0, 1, 6000), rng.uniform(0, 1.5, 6000)
    past = rng.random(6000) < 1 / (1 + np.exp(1 - 1.5 * faster + 2 * gap))
    fit = fit_passing(pd.DataFrame({"circuit": "a", "season": 2023, "faster": faster, "gap": gap, "past": past}))
    assert fit["faster"] == pytest.approx(1.5, abs=0.2) and fit["gap"] == pytest.approx(-2, abs=0.3)


def node(script: str):
    code = f"import * as sim from {json.dumps((ROOT / 'web/sim.js').as_uri())};\n{script}"
    out = subprocess.run(["node", "--input-type=module", "-e", code], capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    return json.loads(out.stdout)


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node")
class TestSimulator:
    def race(self, **changes):
        net = PitNet()
        torch.nn.init.zeros_(net.c.weight), torch.nn.init.constant_(net.c.bias, -4)
        return {
            "total": 50,
            "base": 90,
            "form": 0.0,
            "noise": 0.2,
            "tyres": {"SOFT": [0, 0.9, 0], "MEDIUM": [0, 0.6, 0], "HARD": [0, 0.4, 0], "fuel": -3, "traffic": 0.3},
            "pit": {"green": 20, "spread": 1, "sc": 0.5, "vsc": 0.6},
            "passing": {"base": -1, "faster": 1.5, "gap": -2},
            "neutral": {"sc": {"rate": 0, "laps": 4}, "vsc": {"rate": 0, "laps": 2}},
            "start": [[1, 1, 1], [1, 1, 1]],
            "nets": {"pit": net.export(), "next": np.full((5, 2, 3, 3), 1 / 3).tolist()},
            "drivers": [
                {"name": f"d{i}", "team": f"t{i // 2}", "grid": i + 1, "pace": 0.15 * i, "retire": 0.0}
                for i in range(10)
            ],
            **changes,
        }

    def test_the_network_gives_the_same_chance_as_in_python(self):
        torch.manual_seed(1)
        net = PitNet()
        facts = [
            (12, 20, 57, True, 1, 0, "SC", 0.7, 1),
            (3, 50, 57, False, 2, 2, "", 0.4, 0),
            (25, 30, 70, True, 0, 1, "VSC", 0.5, 0),
        ]
        kinds = ["SOFT", "MEDIUM", "HARD"]
        x = np.concatenate(
            [
                pit_facts(*[np.array([v]) for v in (a, l, t, o, s, kinds[c], n, w, q)])
                for a, l, t, o, s, c, n, w, q in facts
            ]
        )
        ours = torch.sigmoid(net(torch.from_numpy(x))).tolist()
        theirs = node(
            f"const net = {json.dumps(net.export())}; console.log(JSON.stringify({json.dumps(facts)}.map((f) => sim.pitChance(net, sim.pitFacts(...f)))))"
        )
        assert ours == pytest.approx(theirs, abs=1e-4)

    def test_every_place_is_taken_once_and_chances_add_up(self):
        result = node(f"console.log(JSON.stringify(sim.simulate({json.dumps(self.race())}, {{ runs: 300 }})))")
        assert sum(r["win"] for r in result) == pytest.approx(1)
        assert np.array([r["places"] for r in result]).sum(0) == pytest.approx(np.ones(10))
        places = [r["place"] for r in result]
        assert places[0] < places[4] < places[9]  # the faster cars, which also start further ahead

    def test_the_same_seed_gives_the_same_race(self):
        a, b, c = node(
            f"const r = {json.dumps(self.race())}; console.log(JSON.stringify([1, 1, 2].map((seed) => sim.simulate(r, {{ runs: 50, seed }}))))"
        )
        assert a == b != c

    def test_a_bad_strategy_costs_places(self):
        good, bad = (
            "{ start: 1, stops: [{ lap: 24, tyre: 2 }] }",
            "{ start: 0, stops: [{ lap: 2, tyre: 1 }, { lap: 4, tyre: 0 }, { lap: 6, tyre: 0 }] }",
        )
        good, bad = node(
            f"const r = {json.dumps(self.race())}; console.log(JSON.stringify([{good}, {bad}].map((p) => sim.simulate(r, {{ runs: 300, plans: {{ 2: p }} }})[2].place)))"
        )
        assert bad > good + 2

    def test_a_race_can_be_continued_from_the_last_laps(self):
        """Ten seconds ahead with two laps to go: the race is as good as won."""
        laps = [{"state": "", "cars": [[i, 10.0 * i, 2, 20, 1, 6, 0.1 * i, 0] for i in range(10)]}] * 48
        result = node(
            f"console.log(JSON.stringify(sim.simulate(sim.continueFrom({json.dumps(self.race())}, {json.dumps(laps)}, 48), {{ runs: 200 }})))"
        )
        assert result[0]["win"] > 0.97

    def test_the_search_only_offers_legal_strategies(self):
        best = node(f"console.log(JSON.stringify(sim.bestPlans({json.dumps(self.race())}, 0, {{ runs: 40 }})))")
        assert len(best) >= 8
        assert all(len({b["plan"]["start"], *[s["tyre"] for s in b["plan"]["stops"]]}) > 1 for b in best)
        assert best == sorted(best, key=lambda b: -b["points"])

    def test_final_of_the_best_plans(self):
        """The final brings every plan together again, so a plan that is added can't lose by bad luck alone."""
        own = {"start": 1, "stops": [{"lap": 21, "tyre": 2}]}
        best = node(
            f"const r = {json.dumps(self.race())}, also = [{json.dumps(own)}];"
            "console.log(JSON.stringify(sim.bestPlans(r, 0, { runs: 20, final: 3, finalRuns: 150, seed: 5, also }).map((b) => ({ ...b, alone:"
            " sim.points(sim.simulate(r, { runs: 150, seed: 5, plans: { 0: b.plan } })[0]) }))))"
        )
        assert len(best) == 4 and own in [b["plan"] for b in best]
        assert [b["points"] for b in best] == sorted((b["points"] for b in best), reverse=True)
        assert all(b["points"] == b["alone"] for b in best)  # the same number the page shows


@pytest.mark.skipif(not shutil.which("node"), reason="needs Node")
def test_what_if_and_live_race():
    out = json.loads(
        subprocess.run(["node", ROOT / "tests" / "game.mjs"], capture_output=True, text=True, check=True).stdout
    )
    assert sorted(out["grids"]) == list(range(1, 23)) and out["grids"][4] == 1  # everybody else moves back by one
    assert out["state"] == "SC"
    assert out["first"] < out["usual"] < out["last"]
    assert out["trace"] == 45 and out["bounds"]
    assert out["lap"] == 18 and out["tyre"] == 2
    assert out["past"]  # a stop never changes the laps before it
    assert out["again"] is None  # no second stop straight away


def test_map_day_and_reasons():
    out = json.loads(
        subprocess.run(["node", ROOT / "tests" / "more.mjs"], capture_output=True, text=True, check=True).stdout
    )
    assert out["one"] and out["two"] and out["rest"]
    assert out["orders"] == 24  # 27 orders of three tyres, less the 3 of one kind
    assert out["smooth"] == [5, 6, None]
    assert out["window"] == [1, 3]
    before, first, third = out["field"]  # the field closes up, but not on the first lap
    assert first > 0.9 * before and third < 0.5 * before
    assert out["stop"] in (19, 20)  # the cheap laps behind the safety car
    assert out["same"] and out["dry"] and out["variety"] > 35
    assert out["grid"][0] >= 3 and out["grid"][1] <= 14
    assert out["row"] == [[3, 1], [3, 1], [2, 2], [9, 1]]  # the first try counts, a missed day starts again
    assert out["rival"] == [2, 1]
    why = json.loads((ROOT / "web" / "data" / "why.json").read_text())
    for race_id, race in why["races"].items():
        strength = [sum(p) for p in race["parts"]]
        chance = [math.exp(s) for s in strength]
        assert all(abs(c / sum(chance) - w) < 0.02 for c, w in zip(chance, race["win"])), race_id


def test_rewriting_the_season():
    out = json.loads(
        subprocess.run(["node", ROOT / "tests" / "season.mjs"], capture_output=True, text=True, check=True).stdout
    )
    assert out["official"] == [True, True]  # our sums are the official points
    assert [m["in"] for m in out["moved"]] == [[2, 3, 1], [3, 0, 1, 2], [1, 2]]
    assert out["now"] == [[0, 68], [1, 51], [2, 48]]
    assert out["old"] == [[0, 28], [2, 20], [1, 18]]  # no sprints then
    assert out["off"] == [[1, 51], [0, 43], [2, 30]]
    assert out["turns"] == [[1, 3, 0, 2]]  # second place in the race it did not finish


def test_circuits():
    from tools.build_circuits import DATA, facts

    known = {c["id"]: c for c in json.loads((DATA / "circuits.json").read_text(encoding="utf-8"))}
    assert set(known) == {int(f.stem) for f in DATA.glob("20*.json")}
    for race_id in (202606, 202610, 202623):
        now = facts(json.loads((DATA / f"{race_id}.json").read_text())["race"])
        assert now.items() <= known[race_id].items()
    assert known[202606]["pass"] == min(c["pass"] for i, c in known.items() if i > 202600)  # nobody gets past in Monaco
    out = json.loads(
        subprocess.run(["node", ROOT / "tests" / "more.mjs"], capture_output=True, text=True, check=True).stdout
    )
    assert out["rank"] == [0, 1, 0.5]
    assert "vertaking is hard" in out["monaco"]


def test_a_drive_through_is_no_tyre_change():
    from strategy.laps import tyre_changes

    laps = pd.DataFrame(
        {
            "driver_number": [1] * 6 + [2] * 3,
            "lap_number": [1, 2, 3, 4, 5, 6, 1, 2, 3],
            "compound": ["HARD"] * 4 + ["SOFT"] * 2 + ["HARD"] * 3,
            "age": [0, 1, 2, 3, 3, 4, 5, 0, 1],
            "stint": [1, 1, 2, 2, 3, 3, 1, 2, 2],
        }
    )
    pits, sets = tyre_changes(laps)
    assert pits.tolist() == [False, False, False, True, False, False, True, False, False]
    assert sets.tolist() == [1, 1, 1, 1, 2, 2, 1, 2, 2]


def test_real_strategies():
    data = ROOT / "web" / "data"
    out = json.loads(
        subprocess.run(["node", ROOT / "tests" / "more.mjs"], capture_output=True, text=True, check=True).stdout
    )
    assert out["events"] == [
        {"lap": 2, "kind": "SC", "laps": 2},
        {"lap": 5, "kind": "VSC", "laps": 1},
        {"lap": 6, "kind": "SC", "laps": 1},
    ]
    assert out["calls"] == [
        "Ada had the best strategy, 0.9 places better than those of the others. Bo’s cost 1.2 places.",
        "Every strategy in this race was worth about the same.",
        "Nobody did clearly better than the others. Bo’s cost 0.6 places.",
    ]
    for race_id, calls in json.loads((data / "calls.json").read_text()).items():
        site = json.loads((data / f"{race_id}.json").read_text())
        # Not everybody can beat the others. The sum isn't zero, because cars in front lose more by a bad strategy.
        assert abs(sum(gain for _, gain, _ in calls)) < 0.75 * len(calls) and min(gain for _, gain, _ in calls) < 0
        for driver, _, best in calls:
            assert not site["race"]["drivers"][driver]["retired"] and site["plans"][driver]["stops"]
            assert len({best["start"], *(s["tyre"] for s in best["stops"])}) > 1  # the rules ask for two kinds


def test_the_car_its_air_and_the_slow_motion_undercut():
    subprocess.run(["node", "tests/car.mjs"], check=True)
