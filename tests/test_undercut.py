"""The undercut: are the duels found by the right rules, and does the model learn what it should?"""

import json
import subprocess
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from strategy.undercut import chance, duels, fit, reach

ROOT = Path(__file__).parent.parent


def two_cars(gap=1.5, first=10, answer=12, neutral=None, gain=1.0, laps=20):
    """B follows A and stops first. Each lap on new tyres against old ones is worth `gain` seconds."""
    rows = []
    for name, stop, start in (("a", answer, 0.0), ("b", first, gap)):
        end = start
        for lap in range(1, laps + 1):
            ahead_in_tyres = name == "b" and first < lap <= answer
            end += 90 - (gain if ahead_in_tyres else 0) + (20 if lap == stop else 0)
            rows.append(
                dict(
                    race_id=1,
                    season=2025,
                    circuit="x",
                    driver=name,
                    lap=lap,
                    end=end,
                    pits=lap == stop,
                    age=lap if lap <= stop else lap - stop,
                    compound="MEDIUM" if lap <= stop else "HARD",
                    neutral="SC" if lap == neutral else "",
                    wet=False,
                )
            )
    return pd.DataFrame(rows)


def test_a_duel_is_found_and_judged():
    duel = duels(two_cars(gap=1.5, answer=12)).iloc[0]
    assert (duel.behind, duel.ahead, duel.lap, duel.wait) == ("b", "a", 10, 2)
    assert duel.gap == pytest.approx(1.5) and duel.after == pytest.approx(0.5) and duel.won
    assert not duels(two_cars(gap=1.5, answer=11)).iloc[0].won


def test_what_does_not_count():
    assert duels(two_cars(gap=6)).empty  # too far away
    assert duels(two_cars(answer=10)).empty  # both stopped on the same lap
    assert duels(two_cars(first=5, answer=17)).empty  # that was no answer any more
    assert duels(two_cars(neutral=11)).empty  # a safety car in between


def test_the_model_finds_what_made_the_data():
    rng, true = np.random.default_rng(0), np.array([0.7, -0.8, 1.1])
    gap, wait = rng.uniform(0.2, 5, 6000), rng.integers(1, 11, 6000)
    w = fit(gap, wait, rng.random(6000) < chance(true, gap, wait))
    assert np.allclose(w, true, atol=0.15)
    assert np.allclose(chance(w, reach(w, 3), 3), 0.5)


def test_the_page_says_the_same_as_python():
    data = json.loads((ROOT / "web" / "data" / "undercut.json").read_text(encoding="utf-8"))
    script = f"""import {{ chance, evenGap, similar }} from "{(ROOT / "web" / "undercut.js").as_uri()}";
const w = {data["weights"]}, list = [{{ gap: 1, wait: 1 }}, {{ gap: 1.4, wait: 3 }}, {{ gap: 4, wait: 9 }}];
console.log(JSON.stringify([chance(w, 1.3, 1), chance(w, 3, 7), evenGap(w, 2), similar(list, 1.2, 3, 1)[0].wait]));"""
    out = json.loads(
        subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, check=True).stdout
    )
    w = np.array(data["weights"])
    assert out[:3] == pytest.approx([float(chance(w, 1.3, 1)), float(chance(w, 3, 7)), float(reach(w, 2))])
    assert out[3] == 3
    assert all(0 <= gap <= 5 and 1 <= wait <= 10 for *_, gap, wait, _ in data["duels"])


def test_the_radio_warns_after_a_rival_stops():
    script = f"""import {{ readFileSync }} from "node:fs";
import {{ Game }} from "{(ROOT / "web" / "game.js").as_uri()}";
const {{ race }} = JSON.parse(readFileSync("{(ROOT / "web" / "data" / "202610.json").as_posix()}"));
const said = (undercut) => {{ const g = new Game(race, 4, 1, 77); g.undercut = undercut; return Array.from({{ length: race.total }}, (_, k) => g.message(k + 1) || ""); }};
console.log(JSON.stringify([said((gap, wait) => (wait > 1 ? 0.8 : 0.3)), said(null)]));"""
    advised, plain = json.loads(
        subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True, check=True).stdout
    )
    assert any("get past is 30%. In three more laps it is 80%" in text for text in advised)
    assert any("was in the pits." in text for text in plain) and not any("%" in text for text in plain)
