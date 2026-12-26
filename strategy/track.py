"""The shape of each circuit with its hills, from the position of one car during one clean lap (OpenF1)."""

import json

import numpy as np

from race.openf1 import FOLDER, ask, load


def outline(session: int, points: int = 240, others: tuple = ()) -> list:
    """[[x, y, height]] around the lap in equal time steps, scaled to fit into a 1000 x 1000 square, so
    a car moves slowly through corners when it moves from point to point in equal steps. The height has
    the same scale and starts at 0 at the lowest point.
    others: earlier races at this circuit, for when a race has no positions."""
    path = FOLDER / f"{session}_shape.json"
    if path.exists():
        return json.loads(path.read_text())
    laps = [
        l
        for l in load(session, "laps")
        if l["lap_duration"] and l["date_start"] and not l["is_pit_out_lap"] and l["lap_number"] > 2
    ]
    for lap in sorted(laps, key=lambda l: l["lap_duration"])[:8]:
        rows = ask(
            "location",
            **{"session_key": session, "driver_number": lap["driver_number"], "date>": lap["date_start"]},
            **_until(lap),
        )
        path_driven = np.array([[r["x"], r["y"], r["z"]] for r in rows if r["x"] or r["y"]], float)
        if len(path_driven) > 200:
            break
    else:
        if not others:
            raise ValueError(f"no positions for {session}")
        path.write_text(json.dumps(outline(others[-1], points, others[:-1])))
        return json.loads(path.read_text())
    seconds = np.linspace(0, 1, len(path_driven))
    closed = np.stack(
        [np.interp(np.linspace(0, 1, points, endpoint=False), seconds, path_driven[:, i]) for i in (0, 1, 2)], 1
    )
    # Join the end to the beginning without a step.
    fade = np.clip((np.arange(points) - points * 0.95) / (points * 0.05), 0, 1)[:, None]
    closed += fade * (closed[0] - closed[-1])
    low, span = closed.min(0), np.ptp(closed[:, :2], 0).max()
    out = ((closed - low) / span * 1000).round(1)
    out[:, 1] = out[:, 1].max() - out[:, 1]  # on a screen, y points down
    path.write_text(json.dumps(out.tolist()))
    return out.tolist()


def _until(lap):
    from datetime import datetime, timedelta

    return {"date<": (datetime.fromisoformat(lap["date_start"]) + timedelta(seconds=lap["lap_duration"])).isoformat()}
