"""Describes every driver before a race, using only what was known at that moment."""

from collections import defaultdict

import numpy as np
import pandas as pd

NAMES = [
    "grid_score",
    "front_row",
    "pole",
    "grid_vs_usual",
    "driver_form",
    "team_form",
    "team_best_grid",
    "win_rate",
    "mate_gap",
    "driver_finishes",
    "team_finishes",
    "grid_x_track",
    "experience",
    "qualifying",
    "driver_qualifying",
    "team_qualifying",
]


class Average:
    """A running average in which old races slowly lose their weight."""

    def __init__(self, start: float, half_life: float, trust: float = 3.0):
        self.keep = 0.5 ** (1 / half_life)
        self.start, self.total, self.weight = start, start * trust, trust
        self.trust = trust

    def add(self, value: float):
        self.total = self.total * self.keep + value
        self.weight = self.weight * self.keep + 1

    def new_season(self, keep: float):
        """New cars: forget part of what is known and move back towards the start value."""
        self.total = self.total * keep + self.start * self.trust * (1 - keep)
        self.weight = self.weight * keep + self.trust * (1 - keep)

    @property
    def value(self) -> float:
        return self.total / self.weight


def score(position, size):
    """1 for first place, 0 for last. The steps are larger at the front."""
    return 1 - np.log(position) / np.log(size)


def closeness(gap):
    """Turns the percent behind pole into a number that is high at the front, where tenths matter."""
    return -np.log(gap + 0.3)


def build(results: pd.DataFrame, half_life: float = 8, season_keep: float = 0.7) -> pd.DataFrame:
    """Adds the columns in NAMES. Each race is described first and learned from afterwards.
    results should have the column gap from race/qualifying.py."""
    if "gap" not in results:
        results = results.assign(gap=np.nan)
    driver_form = defaultdict(lambda: Average(0.25, half_life))
    driver_grid = defaultdict(lambda: Average(0.25, half_life))
    team_form = defaultdict(lambda: Average(0.25, half_life))
    team_grid = defaultdict(lambda: Average(0.3, half_life))
    wins = defaultdict(lambda: Average(0.03, half_life))
    mate_gap = defaultdict(lambda: Average(0.0, 3 * half_life))
    driver_finishes = defaultdict(lambda: Average(0.85, 3 * half_life))
    team_finishes = defaultdict(lambda: Average(0.85, 2 * half_life))
    track = defaultdict(lambda: Average(0.55, 6))  # how closely results follow the grid here
    driver_gap = defaultdict(lambda: Average(1.5, half_life, 1.0))  # percent behind pole
    team_gap = defaultdict(lambda: Average(1.5, half_life, 1.0))
    starts = defaultdict(int)
    of_team = (team_form, team_grid, team_finishes, team_gap)
    of_driver = (driver_form, driver_grid, wins, driver_gap)

    rows, season = [], None
    for _, race in results.groupby("race_id", sort=True):
        size = len(race)
        if race.season.iloc[0] != season:
            season = race.season.iloc[0]
            for group in of_team + of_driver:
                for average in group.values():
                    average.new_season(season_keep)

        circuit, gap = race.circuit.iloc[0], race.gap.clip(upper=3)
        worst = gap.max() if gap.notna().any() else 3.0
        for r in race.itertuples():
            grid = score(r.grid, size)
            rows.append(
                (
                    r.Index,
                    grid,
                    r.grid <= 2,
                    r.grid == 1,
                    grid - driver_grid[r.driver].value,
                    driver_form[r.driver].value,
                    team_form[r.team].value,
                    team_grid[r.team].value,
                    wins[r.driver].value,
                    mate_gap[r.driver].value,
                    driver_finishes[r.driver].value,
                    team_finishes[r.team].value,
                    grid * (track[circuit].value - 0.55),
                    np.log1p(starts[r.driver]) / 5,
                    closeness(worst if np.isnan(gap[r.Index]) else gap[r.Index]),
                    closeness(driver_gap[r.driver].value),
                    closeness(team_gap[r.team].value),
                )
            )
        for driver, value in zip(race.driver, gap):
            if not np.isnan(value):
                driver_gap[driver].add(value)
        for team, value in gap.groupby(race.team).min().dropna().items():
            team_gap[team].add(value)

        ran = race[race.started]
        for r in ran.itertuples():
            grid = score(r.grid, size)
            driver_grid[r.driver].add(grid)
            driver_finishes[r.driver].add(not r.retired)
            team_finishes[r.team].add(not r.retired)
            wins[r.driver].add(r.finish == 1)
            starts[r.driver] += 1
            if not r.retired:
                driver_form[r.driver].add(score(r.finish, size))
                team_form[r.team].add(score(r.finish, size))
        for team, cars in ran.groupby("team"):
            team_grid[team].add(score(cars.grid.min(), size))
            if len(cars) == 2:
                a, b = cars.itertuples()
                gap = score(a.grid, size) - score(b.grid, size)
                mate_gap[a.driver].add(gap)
                mate_gap[b.driver].add(-gap)
        done = ran[~ran.retired]
        if len(done) > 5:
            track[circuit].add(np.corrcoef(done.grid.rank(), done.finish)[0, 1])

    table = pd.DataFrame(rows, columns=["row", *NAMES]).set_index("row").astype(float)
    return results.join(table)
