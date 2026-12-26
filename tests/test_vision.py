import json
import subprocess

import numpy as np
import pytest
from PIL import Image

from tools.stamp import stamp
from vision.damage import TESTS, damaged, smear
from vision.detect import CROP, crop, separate
from vision.learn import rounds
from vision.line import Passing, Standings, TimingLine
from vision.track import Tracker, overlap


def test_overlap_by_hand():
    assert overlap([0, 0, 2, 2], [[1, 0, 3, 2], [0, 0, 2, 2], [5, 5, 6, 6]])[0] == pytest.approx([1 / 3, 1, 0])


def drive(tracker, starts, speeds, frames, hide=lambda car, frame: False, seed=0):
    """Moves boxes of 80 x 30 pixels and returns the track number each car had in each frame."""
    rng, seen = np.random.default_rng(seed), []
    for frame in range(frames):
        cars = [c for c in range(len(starts)) if not hide(c, frame)]
        boxes = [
            [*(p := np.array(starts[c]) + frame * np.array(speeds[c]) + rng.normal(0, 1, 2)), *(p + [80, 30])]
            for c in cars
        ]
        ids = {cars[i]: t.id for t, i in tracker.update(boxes, [0.9] * len(boxes))}
        seen.append(ids)
    return seen


def test_cars_keep_their_number():
    seen = drive(Tracker(), [(0, 0), (0, 100), (900, 200)], [(12, 0), (20, 1), (-15, 0)], 40)
    for car in range(3):
        assert len({ids[car] for ids in seen[3:]}) == 1
    assert len(set(seen[-1].values())) == 3


def test_a_car_hidden_for_a_moment_is_recognised():
    seen = drive(Tracker(), [(0, 0)], [(10, 0)], 50, hide=lambda c, f: 20 <= f < 32)
    assert seen[19][0] == seen[40][0]


def test_an_overtake_does_not_swap_numbers():
    seen = drive(Tracker(), [(0, 0), (200, 22)], [(18, 0), (10, 0)], 50)
    assert seen[5] == seen[-1]


def test_one_false_alarm_is_no_car():
    tracker = Tracker()
    tracker.update([[0, 0, 50, 50]], [0.9])
    assert all(not tracker.update([], []) for _ in range(5)) and not tracker.tracks


def test_teams_are_decided_by_all_frames_together():
    tracker = Tracker()
    for frame in range(20):
        for track, _ in tracker.update([[frame, 0, frame + 50, 50]], [0.9]):
            track.vote([0.3, 0.7] if frame % 4 == 0 else [0.7, 0.3])
    assert tracker.tracks[0].team[0] == 0


def test_crossing_time_lies_between_the_frames():
    tracker, line, crossed = Tracker(), TimingLine((105, 0), (105, 100)), []
    for frame in range(12):
        x = 10 * frame
        tracks = [t for t, _ in tracker.update([[x, 20, x + 40, 50]], [0.9])]
        crossed += line.update(tracks, frame / 10)
    assert len(crossed) == 1 and crossed[0][1] == pytest.approx(0.85, abs=0.03)


DRIVERS = {"A1": "a", "B1": "b", "A2": "a", "B2": "b"}


def passings(times):
    return [Passing(0, DRIVERS[name], 1, t) for t, name in sorted((t, n) for n, ts in times.items() for t in ts)]


def replay(times):
    table = Standings(DRIVERS)
    return table, [table.add(p) for p in passings(times)]


def test_order_laps_and_gaps():
    table, _ = replay({"A1": [90, 180, 270], "B1": [91, 181, 269], "A2": [93, 185, 277], "B2": [95, 187]})
    assert [(n, laps) for n, laps, _ in table.order()] == [("B1", 3), ("A1", 3), ("A2", 3), ("B2", 2)]
    assert [gap for *_, gap in table.order()] == pytest.approx([0, 1, 8, 6])


def test_a_pit_stop_does_not_swap_the_two_cars_of_a_team():
    """A1 loses 25 seconds in lap 3 and falls behind A2. The camera only sees 'a' twice."""
    times = {"A1": [90, 180, 295, 385], "A2": [100, 190, 280, 370]}
    table, names = replay(times)
    assert table.times["A1"] == times["A1"] and table.times["A2"] == times["A2"]


def test_a_passing_nobody_can_have_made_is_put_aside():
    table, names = replay({"A1": [90], "A2": [91], "B1": [92]})
    assert table.add(Passing(9, "a", 1, 100)) is None and len(table.unknown) == 1


def test_the_browser_gives_the_same_answers():
    """web/follow.js has the same methods as the Python files, for the camera page."""
    rng = np.random.default_rng(4)
    start, speed = rng.uniform([0, 0], [300, 400], (7, 2)), rng.uniform([4, -1], [18, 1], (7, 2))
    frames = []
    for k in range(70):
        cars = [c for c in range(7) if rng.random() > 0.1]
        corner = start[cars] + k * speed[cars] + rng.normal(0, 1.5, (len(cars), 2))
        frames.append(
            {
                "boxes": np.hstack([corner, corner + [90, 34]]).tolist(),
                "scores": rng.uniform(0.2, 1, len(cars)).tolist(),
            }
        )
    drivers = {f"{team}{n}": team for team in "abc" for n in (1, 2)}
    pace = {d: 80 + rng.normal(0, 0.4) for d in drivers}
    passings = sorted(
        (3 * i + lap * pace[d] + rng.normal(0, 0.2), d)
        for lap in range(15)
        for i, d in enumerate(drivers)
        if rng.random() > 0.03
    )
    passings = [(drivers[d], t, {d: 0.7, d[0] + "21"[int(d[1]) - 1]: 0.3}) for t, d in passings]
    line = [(500, -200), (520, 700)]

    tracker, timing, standings, seen, crossed = Tracker(), TimingLine(*line), Standings(drivers), [], []
    for k, frame in enumerate(frames):
        cars = tracker.update(frame["boxes"], frame["scores"])
        seen.append(sorted([t.id, i, *t.box] for t, i in cars))
        crossed += [[t.id, time] for t, time in timing.update([t for t, _ in cars], k / 25)]
    names = [standings.add(Passing(0, team, 1, time), cue) for team, time, cue in passings]

    corner = rng.uniform(0, 200, (60, 2))
    boxes = np.hstack([corner, corner + rng.uniform(20, 120, (60, 2))])
    kept = separate(boxes, -np.arange(60.0))
    text = json.dumps(
        {
            "frames": frames,
            "line": line,
            "drivers": list(drivers.items()),
            "passings": passings,
            "boxes": boxes.tolist(),
        }
    )
    js = json.loads(
        subprocess.run(["node", "tests/follow.mjs"], input=text, text=True, capture_output=True, check=True).stdout
    )
    assert 5 < len(kept) < 60 and js["kept"] == kept
    assert len(crossed) >= 5 and js["names"] == names
    assert [len(s) for s in js["seen"]] == [len(s) for s in seen]
    assert np.allclose(np.vstack([s for s in js["seen"] if s]), np.vstack([s for s in seen if s]), atol=1e-6)
    assert np.allclose(js["crossed"], crossed)
    assert [r[:2] for r in js["order"]] == [list(r[:2]) for r in standings.order()]


def test_a_part_of_a_car_is_no_second_car():
    whole, front, neighbour = [0, 0, 100, 40], [0, 2, 45, 38], [90, 0, 190, 40]
    assert separate(np.array([whole, front, neighbour], float), np.array([0.9, 0.6, 0.8])) == [0, 2]


def test_the_car_number_decides_between_team_mates():
    subprocess.run(["node", "tests/number.mjs"], check=True)


def test_every_file_of_the_website_gets_a_new_address():
    text = """import { a } from "./sim.js"; fetch(`data/${id}.json`); new Worker("worker.js"); import("https://cdn.example/x.js")"""
    new = stamp(text, "854a5fe")
    assert (
        new
        == """import { a } from "./sim.js?v=854a5fe"; fetch(`data/${id}.json?v=854a5fe`); new Worker("worker.js?v=854a5fe"); import("https://cdn.example/x.js")"""
    )


def test_a_car_seen_by_a_video_camera():
    rng = np.random.default_rng(0)
    picture = Image.fromarray(rng.integers(0, 256, (300, 600, 3), np.uint8))
    flat = np.full((4, 50, 3), 90, np.uint8)
    assert (smear(flat, 7) == flat).all()  # nothing to blur in one colour
    line = np.zeros((1, 21, 3), np.uint8)
    line[0, 10] = 200
    assert (smear(line, 5)[0, :, 0] > 0).sum() == 5 and smear(line, 5).sum() == line.sum()
    for how in TESTS.values():
        first, again = (damaged(picture, (100, 50, 500, 250), np.random.default_rng(1), **how) for _ in range(2))
        assert first.shape == (CROP, CROP, 3) and (first == again).all()
    clear = damaged(picture, (100, 50, 500, 250), rng, 400)
    assert np.abs(clear.astype(int) - crop(picture, (100, 50, 500, 250))).mean() < 3  # no damage, the same car


def test_a_photographer_is_never_split():
    group = ["a"] * 5 + [f"p{i}" for i in range(20)] + [""] * 30 + ["a"] * 3
    fold = rounds(group)
    assert len({f for f, g in zip(fold, group) if g == "a"}) == 1 and fold.max() == 9
    assert set(fold[25:55]) == set(range(10))
