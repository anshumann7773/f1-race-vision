"""Writes the data of the website: one file per race, learned only from the races before it.

python tools/build_site.py 2026        needs the downloads of race.openf1 and Node
"""

import json
import subprocess
import sys
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))
from race.before import walk_forward
from race.data import DATA, load_laps, load_results
from race.live import GAPS, ORDER, LiveModel, states
from race.newest import add_newest
from race.openf1 import load, sessions
from race.qualifying import add_gaps
from strategy.export import Knowledge, anchored, length_and_base, replay
from strategy.laps import DRY, all_laps, complete, race_id_of
from strategy.track import outline

OUT = ROOT / "web" / "data"


def tables():
    """The big tables take a while, so they are kept until new races arrive."""
    path, done = DATA / "tables.pkl", sum(complete(s["session_key"]) for s in sessions())
    if path.exists():
        count, *saved = pd.read_pickle(path)
        if count == done:
            return saved
    results = add_gaps(add_newest(load_results()))
    saved = [results, walk_forward(results, 201100), all_laps(results)]
    pd.to_pickle([done, *saved], path)
    return saved


def real_plans(race: dict, laps: pd.DataFrame, race_id: int) -> list:
    """What every driver really did: {start, stops}. None if they used rain tyres."""
    out = []
    for d in race["drivers"]:
        t = laps[(laps.race_id == race_id) & (laps.driver == d["name"])].sort_values("lap")
        kinds = t.compound.tolist()
        if not kinds or any(k not in DRY for k in kinds):
            out.append(None)
            continue
        stops = [
            {"lap": int(l), "tyre": DRY.index(kinds[i + 1])}
            for i, (l, p) in enumerate(zip(t.lap, t.pits))
            if p and i + 1 < len(kinds)
        ]
        out.append({"start": DRY.index(kinds[0]), "stops": stops})
    return out


def one_race(job) -> dict:
    session, laps, before, race_id = job
    know = Knowledge(laps, before, race_id)
    race = anchored(know.race(race_id, *length_and_base(laps, race_id)))
    people = {d["name_acronym"]: d for d in load(session["session_key"], "drivers")}
    result = before[before.race_id == race_id].set_index("driver")
    for d in race["drivers"]:
        p = people.get(d["code"], {})
        d.update(
            first=p.get("first_name") or "",
            last=p.get("last_name") or d["name"].replace("_", " ").title(),
            teamName=p.get("team_name") or d["team"],
            colour="#" + (p.get("team_colour") or "888888"),
            number=p.get("driver_number"),
            finish=int(result.finish[d["name"]]),
            retired=bool(result.retired[d["name"]]),
        )
    wet = float(laps[laps.race_id == race_id].wet.mean())
    return {
        "race": race,
        "laps": replay(know, race, laps, race_id),
        "plans": real_plans(race, laps, race_id),
        "outline": outline(session["session_key"]),
        "date": session["date_start"][:10],
        "wet": round(wet, 2),
        "place": session["location"],
    }


def live_chances(sites: list, laps: pd.DataFrame, before: pd.DataFrame, results: pd.DataFrame, step: int = 2):
    """Chances after every second lap: the average of the simulator and of the trained live model."""

    def run(part):
        text = "\n".join(json.dumps({"race": s["race"], "laps": s["laps"]}) for s in part)
        return subprocess.run(
            ["node", str(ROOT / "tools/simulate_live.mjs"), "800", str(step)],
            input=text,
            text=True,
            capture_output=True,
            check=True,
        ).stdout

    with ThreadPoolExecutor() as pool:
        lines = "".join(pool.map(run, [sites[i::4] for i in range(4)])).splitlines()
    simulated = {x["id"]: x["chances"] for x in map(json.loads, lines)}
    past = states(load_laps(results), before[before.race_id < 202300])
    model, order = LiveModel(GAPS).fit(past), LiveModel(ORDER).fit(past).model
    (OUT / "live.json").write_text(
        json.dumps({k: getattr(order, k).round(6).tolist() for k in ("mean", "scale", "weights")})
    )
    now = states(laps[["race_id", "driver", "lap", "position"]].assign(elapsed=laps.end), before)
    now["live"] = model.chance(now)
    live = now.set_index(["race_id", "lap", "driver"]).live.to_dict()
    for site in sites:
        race, rows = site["race"], []
        for point in simulated[race["id"]]:
            chance = np.array(point["win"])
            if point["lap"]:
                trained = np.array([live.get((race["id"], point["lap"], d["name"]), 0) for d in race["drivers"]])
                chance = (chance + trained) / 2
            else:
                b = before[before.race_id == race["id"]].set_index("driver").win
                chance = (chance + np.array([b[d["name"]] for d in race["drivers"]])) / 2
            rows.append({"lap": point["lap"], "win": (chance / chance.sum()).round(4).tolist()})
        site["chances"] = rows


def entry(site: dict) -> dict:
    """What the list of races shows: the name, the winner and a small drawing of the circuit."""
    race, winner = site["race"], next(d for d in site["race"]["drivers"] if d["finish"] == 1)
    return {
        "id": race["id"],
        "name": race["name"],
        "date": site["date"],
        "wet": site["wet"],
        "place": site["place"],
        "winner": winner["last"],
        "outline": [[round(x), round(y)] for x, y, _ in site["outline"][::3]],
    }


if __name__ == "__main__":
    season = int(sys.argv[1]) if len(sys.argv) > 1 else 2026
    results, before, laps = tables()
    jobs = [
        (s, laps, before, race_id_of(s, results))
        for s in sessions()
        if s["year"] == season and complete(s["session_key"])
    ]
    jobs = [j for j in jobs if (laps.race_id == j[3]).any()]
    for s, *_ in jobs:  # one after the other, because OpenF1 limits the requests
        outline(
            s["session_key"],
            others=tuple(
                o["session_key"]
                for o in sessions()
                if o["circuit_short_name"] == s["circuit_short_name"] and o["session_key"] < s["session_key"]
            ),
        )
    with ProcessPoolExecutor() as pool:
        sites = list(pool.map(one_race, jobs))
    OUT.mkdir(parents=True, exist_ok=True)
    live_chances(sites, laps, before, results)
    for site in sites:
        (OUT / f"{site['race']['id']}.json").write_text(json.dumps(site, separators=(",", ":")))
    index = [entry(s) for s in sites]
    old = json.loads((OUT / "index.json").read_text()) if (OUT / "index.json").exists() else []
    index += [r for r in old if r["id"] // 100 != season]
    (OUT / "index.json").write_text(json.dumps(sorted(index, key=lambda r: r["id"]), separators=(",", ":")))
    print(f"{len(sites)} races, {sum(f.stat().st_size for f in OUT.glob('*.json')) / 1e6:.1f} MB")
