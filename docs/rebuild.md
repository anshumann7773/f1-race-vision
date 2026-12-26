# Repeating the tests and rebuilding the data

Python 3.11 or newer and Node 20 or newer. Run everything from the main folder.

```
pip install -r requirements.txt
python -m pytest                    # a few seconds
python evaluate.py                  # the ranking model, under a minute
python -m race.openf1               # downloads tyres and laps, about 35 minutes
python evaluate_strategy.py         # the simulator, about 4 minutes
python evaluate_undercut.py         # the undercut, about 15 seconds
python evaluate_title.py            # the title fight, about a minute
python -m race.openf1 practice      # practice laps, only for the next test, more than an hour
python evaluate_practice.py         # does practice help? under a minute
python tools/build_site.py 2026     # the data of the website
python tools/build_why.py           # the reasons behind the chances
python tools/build_title.py         # the title fight
python tools/build_season.py        # all results, for rewriting the season
python tools/build_circuits.py      # what sets the circuits apart
python tools/build_calls.py         # what every real strategy was worth, about 20 minutes
python tools/build_undercut.py      # every undercut since 2023
python tools/build_proof.py         # the test results the website shows
node tools/car_triangles.mjs data/air   # the 3D car as triangles, needs Playwright and the local server on port 8123
python tools/air.py data/air        # the air around the car, needs numba, about an hour
node tools/side_view.mjs            # the two cars of the slow-motion undercut
python -m vision.photos             # free photos from Wikimedia Commons, slow because downloads are limited
python -m vision.learn              # teaches the camera the teams, about ten minutes
python tools/build_samples.py       # the sample photos and the page with their credits
python tools/check_standings.py     # can the camera tell team mates apart over a race?
python -m vision.watch race.mp4     # the camera without the browser
```
