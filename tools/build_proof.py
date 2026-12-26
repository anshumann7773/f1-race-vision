"""Collects the test results that the website shows into web/data/proof.json."""

import json
from pathlib import Path

ROOT = Path(__file__).parent.parent


def read(name):
    path = ROOT / "results" / f"{name}.json"
    return json.loads(path.read_text()) if path.exists() else None


if __name__ == "__main__":
    predictor, strategy, camera, standings, title, undercut = map(
        read, ("predictor", "strategy", "camera", "standings", "title", "undercut")
    )
    before = predictor["before_race"]
    during = strategy["during_race"]
    out = {
        "before": {
            "races": before["model"]["races"],
            "calibration": before["calibration"],
            "model": before["model"],
            "grid": before["grid"],
            "seasons": before["seasons"],
            "against_pole": before["against_pole"],
        },
        "during": {"races": during["races"], "models": during["models"]},
        "stops": strategy["stops"],
        "places_off": strategy["before_race"]["places_off"],
        "standings": standings,
        "title": title,
        "undercut": undercut and {k: undercut[k] for k in ("duels", "simulator_by_answer")},
    }
    if (ROOT / "web" / "models" / "camera.json").exists():
        out["camera"] = camera
    (ROOT / "web" / "data" / "proof.json").write_text(json.dumps(out))
