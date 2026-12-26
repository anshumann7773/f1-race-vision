"""Writes web/data/undercut.json: every undercut since 2023, the model and how well it did.

python tools/build_undercut.py     after evaluate_undercut.py
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).parent.parent
sys.path.insert(0, str(ROOT))
from race.openf1 import load, sessions
from strategy.undercut import duels
from tools.build_site import OUT, tables


def surnames() -> dict:
    """{code: last name}, spelled as in the official lists."""
    out = {}
    for session in sessions():
        for d in load(session["session_key"], "drivers"):
            if d.get("last_name"):
                out[d["name_acronym"]] = d["last_name"]
    return out


if __name__ == "__main__":
    results, _, laps = tables()
    test = json.loads((ROOT / "results" / "undercut.json").read_text())
    d, names = duels(laps), surnames()
    code = results.sort_values("race_id").drop_duplicates("driver", keep="last").set_index("driver").code
    people = sorted(set(d.behind) | set(d.ahead))
    races = results.drop_duplicates("race_id").set_index("race_id")
    out = {
        "weights": test["weights"],
        "even": [r["seconds"] for r in test["even_chance_from"]],
        "test": {k: test[k] for k in ("tested", "tested_races", "model", "gap_only", "always")},
        "drivers": [names.get(code[p], p.split("_")[-1].title()) for p in people],
        "races": {
            int(r): [races.race[r].replace(" Grand Prix", ""), races.circuit[r]] for r in sorted(d.race_id.unique())
        },
        "duels": [
            [
                int(r.race_id),
                people.index(r.behind),
                people.index(r.ahead),
                int(r.lap),
                round(r.gap, 1),
                int(r.wait),
                round(r.after, 1),
            ]
            for r in d.itertuples()
        ],
    }
    (OUT / "undercut.json").write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(len(d), "duels,", (OUT / "undercut.json").stat().st_size // 1000, "KB")
