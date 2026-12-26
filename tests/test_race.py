import numpy as np
import pandas as pd
import pytest

from race.features import NAMES, build
from race.live import GAPS, describe
from race.practice import weekend_pace
from race.ranking import RankingModel, top_chance, win_chance
from race.score import measure


def season(races=12, seed=0):
    """Eight invented drivers. Driver 0 is the fastest, driver 7 the slowest."""
    rng, rows = np.random.default_rng(seed), []
    for race in range(1, races + 1):
        grid = np.argsort(np.argsort(np.arange(8) + rng.normal(0, 1.5, 8))) + 1
        finish = np.argsort(np.argsort(np.arange(8) + rng.normal(0, 2, 8))) + 1
        rows += [
            dict(
                season=2020,
                race_id=202000 + race,
                circuit=f"c{race % 4}",
                driver=f"d{i}",
                team=f"t{i // 2}",
                grid=grid[i],
                finish=finish[i],
                retired=False,
                started=True,
            )
            for i in range(8)
        ]
    return pd.DataFrame(rows)


def test_features_never_see_the_race_itself_or_later_ones():
    races = season()
    changed = races.copy()
    late = changed.race_id >= 202008
    changed.loc[late, "finish"] = 9 - changed.loc[late, "finish"]
    until = races.race_id <= 202008  # race 8 itself has a new result, but it is described before
    a, b = build(races)[NAMES][until], build(changed)[NAMES][until]
    pd.testing.assert_frame_equal(a, b)


def test_ranking_model_finds_the_known_weights():
    rng = np.random.default_rng(1)
    x = rng.normal(size=(3000, 6, 2))
    order = np.argsort(-(x @ [1.5, -0.5] + rng.gumbel(size=(3000, 6))), axis=1)
    finish = np.argsort(order, axis=1) + 1
    model = RankingModel(places=2, ridge=0).fit(np.repeat(np.arange(3000), 6), x.reshape(-1, 2), finish.ravel())
    assert model.weights / model.scale == pytest.approx([1.5, -0.5], abs=0.07)


def test_slope_of_the_loss_is_right():
    """The fit has to be a minimum: small steps in any direction make the winner less likely."""
    races = build(season(30))
    model = RankingModel(places=1, ridge=0).fit(
        races.race_id.values, races[["grid_score", "driver_form"]], races.finish.values
    )

    def loss():
        chance = win_chance(model.strength(races[["grid_score", "driver_form"]]), races.race_id.values)
        return -np.log(chance[races.finish == 1]).sum()

    best = loss()
    for i in range(2):
        for step in (-0.05, 0.05):
            model.weights[i] += step
            assert loss() > best
            model.weights[i] -= step


def test_chances_of_a_race_add_up():
    strength, race = np.array([1.0, 0, 3, 2, 900]), np.array([7, 7, 7, 9, 9])
    chance = win_chance(strength, race)
    assert chance[:3].sum() == pytest.approx(1) and chance[3:].sum() == pytest.approx(1)
    assert top_chance(np.array([2.0, 1, 0, 0, -1]), places=3).sum() == pytest.approx(3)


def test_simulated_podiums_agree_with_the_formula():
    strength = np.array([2.0, 1, 0, -1])
    assert top_chance(strength, places=1, draws=100_000) == pytest.approx(win_chance(strength, np.zeros(4)), abs=0.01)


def test_measure_on_a_case_worked_out_by_hand():
    result = measure([0.5, 0.5, 0.25, 0.75], [1, 0, 1, 0], [1, 1, 2, 2])
    assert result["log_loss"] == pytest.approx((np.log(2) + np.log(4)) / 2)
    assert result["favourite_won"] == 0.5
    assert result["brier"] == pytest.approx((0.5 + 2 * 0.75**2) / 2)


def test_live_facts_have_one_column_per_fact_and_phase():
    facts = describe(
        np.array([0.5, 0.1]), np.array([1, 2]), np.array([0, 3.0]), np.array([10, 10]), np.array([50, 50]), GAPS
    )
    assert facts.shape == (2, 15) and np.isfinite(facts).all()


def test_practice_pace_sees_through_tyres():
    """Car 1 is the fastest, but drives only on the slowest tyre."""
    rng, rows = np.random.default_rng(1), []
    for number, slower, tyres in (
        (1, 0.0, ["HARD"]),
        (2, 0.4, ["HARD", "SOFT"]),
        (3, 0.8, ["HARD", "SOFT"]),
        (4, 1.2, ["SOFT"]),
    ):
        for tyre in tyres:
            for age in range(30):
                seconds = 90 * (1 + (slower + 1.5 * (tyre == "HARD") + 0.02 * age + rng.normal(0, 0.1)) / 100)
                rows.append(dict(number=number, seconds=seconds, tyre=tyre, age=age, stint=1, session="Practice 2"))
    runs = pd.DataFrame(rows)
    assert runs[runs.number == 1].seconds.median() > runs[runs.number == 4].seconds.median()
    assert list(weekend_pace(runs).sort_values().index) == [1, 2, 3, 4]


def test_lapped_cars_have_not_retired():
    from race.data import reached_the_flag

    assert all(map(reached_the_flag, ["Finished", "Lapped", "+1 Lap", "+6 Laps"]))
    assert not any(map(reached_the_flag, ["Engine", "Retired", "Disqualified", "Did not start", "Collision damage"]))
