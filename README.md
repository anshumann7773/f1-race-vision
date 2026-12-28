# Undercut

**[Try it in your browser](https://anshumann7773.github.io/f1-race-vision/)**

Take a Formula 1 car apart, then win a real race with it. The page starts with a 3D car whose parts you can try out one by one, and ends in a simulator that shows what another pit stop would have changed in a real race of 2025 or 2026. Behind it are models trained on past races and an air flow calculated for this exact car. Everything runs in your browser.

![Driving, taking the car apart, blowing smoke over it, moving its wings, braking and using the battery](docs/opening.webp)

![Drawing a wing into the wind tunnel](docs/tunnel.jpg)

Then move a pit stop in a real race and see how the result changes.

![A safety car comes out, and the search finds the lap to stop on](docs/demo.gif)

A safety car on lap 14 ruins the real strategy: Hamilton's chance of winning falls from 7% to under 1%. Stopping behind it instead gives 14%.

The circuits are drawn in 3D with their real rises and falls (2.4 times higher than in reality, so that you can see them). The land between is filled in from the heights of the road. You can also ride along behind your driver.

## What you can do

- **Take the car apart:** blow smoke over it, flatten its wings, look under the floor, brake until the discs glow, and draw your own shape (or your name) into a live wind tunnel.
- **Change a real race:** drag pit stops, change tyres, send out a safety car, or let it look for the best strategy. A link leads back to exactly the race you set up.
- **Race it live:** you are the pit wall and decide when to stop. A friend can get the same race with the same luck.
- **See when an undercut works:** all 484 real ones since 2023, with a chance for any duel you set up.
- **Follow the season:** each driver's chance of becoming champion after every race, and a table in which you can change any result. In 2025, one better result in any of 16 races would have made Verstappen champion.
- **Point a camera at it:** it finds the cars in a photo, a video or your webcam, names the teams and times them at a line. A small vision-language model answers questions about the picture on your own device.

The simulator has every race of 2025 and 2026 except Miami 2025, because OpenF1 only has the second half of that race. **Show me how**, beside the simulator, works the controls for you in about a minute.

![The camera names two Aston Martins and a Haas](docs/camera.jpg)

Photo: [Steffen Prößdorf](https://commons.wikimedia.org/wiki/File:2026-08-23_Motorsport,_Formel_1,_Gro%C3%9Fer_Preis_der_Niederlande_2026_STP_2912.jpg), CC BY-SA 4.0, with frames and names added.

## How good is it?

Every race was predicted by models that had learned only from earlier races. The error is the log loss: 0 is perfect, and being sure of the wrong winner costs the most.

| Test | Undercut | Simple rule |
|---|---:|---:|
| Winner before the start, 93 races since 2023, error | **1.13** | 1.39 (chances by starting place) |
| Favourite won, same races | 58% | **60%** (pole position) |
| Winner during the race, 70 races, error | **0.72** | 0.78 (running order only) |
| Finishing place wrong by, 70 races | **2.03** | 2.26 (starting place) |
| Undercut worked or not, 334 duels, right | **75%** | 52% (always the usual share) |
| Later champion, after every race since 2023, error | **0.51** | 0.57 (points only) |
| Team in a photo, by a photographer it never saw, 122 photos | **96%** | |

The model does not pick more winners than "pole position wins". Its better error comes almost only from 2023, when one driver won nearly everything: that season brings 86% of the gain. In the 71 races since then it is level with the simple rule (1.32 against 1.37, which can be luck). The 96% is a first estimate, because there are only 8 to 13 photos per team. What didn't work, the ranges and the camera tests in detail are in [docs/results.md](docs/results.md).

## How it works

The opening:

- **The car** ([web/car.js](web/car.js)) is not a downloaded model. Every surface is made by code from the main measures of the 2026 rules (wheelbase, width, tyres, narrower floor). It belongs to no team.
- **The air** ([tools/air.py](tools/air.py)) comes from a lattice Boltzmann simulation of this car: 3.3 million cells of 2.75 cm for the right half, with a moving road and turning wheels, and a second pass on cells of half that size around the floor. The result, 4 cm apart, is what the page loads (about 0.4 MB for each position of the wings). The smoke is traced through it in the browser.
- **The wind tunnel** ([web/tunnel.js](web/tunnel.js)) uses the same method in two dimensions, live, on 512 × 192 cells in WebGL.
- **Other numbers** on the way: the braking energy is that of 800 kg slowed by a simple grip model, of which the electric motor can take 350 kW. The remaining downforce behind another car is what the FIA expected from the 2026 rules (about 80% at 10 metres, 90% at 20). The tyre curve is the model's own.

The race:

1. **Ranking model** ([race/](race)): gives each driver a strength from starting place, qualifying gap, form, team and reliability, and turns the strengths into chances (Plackett-Luce). It is trained again before every race.
2. **Tyres** ([strategy/tyres.py](strategy/tyres.py)): learns from every lap since 2023 how each tyre wears, in general and at each circuit. A new circuit starts from the general behaviour.
3. **Pit walls** ([strategy/events.py](strategy/events.py)): a small neural network has learned when real teams stop. The other cars in the simulation follow it, so they react to safety cars and worn tyres.
4. **Simulator** ([web/sim.js](web/sim.js)): drives lap by lap with overtaking, traffic, safety cars, slow stops and retirements. The same file runs in the browser and in the tests.
5. **Title fight** ([race/title.py](race/title.py)): a second ranking model without starting grids, because nobody knows those for future races. It races the rest of the season 20,000 times and lets the form of drivers and teams drift on the way.
6. **Camera** ([vision/](vision), [web/vision.js](web/vision.js)): one network finds the cars (D-FINE), a second one describes each car (SigLIP 2), and a small layer trained on free photos turns the description into a team. A tracker follows each car and takes its time at a line. The two cars of a team look almost the same, so it keeps several possible stories and lets later laps decide. Replaying 68 real races, 88% of the passings get the right driver even if the picture alone is right only 60% of the time.
7. **Language model** ([web/ask.js](web/ask.js)): Qwen3.5 with 0.8 billion parameters. It does not know the cars of 2026, so the teams found by the camera are written into the question.

## Try it

The website needs no installation, only a local web server:

```
python -m http.server --directory web
```

Then open http://localhost:8000. For the tests (Python 3.11 or newer, and Node 20 or newer):

```
pip install -r requirements.txt
python -m pytest        # a few seconds
python evaluate.py      # the ranking model on past races, under a minute
```

Everything else, from downloading the laps to training the camera, is in [docs/rebuild.md](docs/rebuild.md).

## Limits

- The air is slower and thicker than around a real car (a far lower Reynolds number), because the cells are centimetres large. The flow looks right in its main lines: high pressure at the nose, air thrown upwards by the rear wing, a slow wake. Don't read forces from it. The drawn shapes in the wind tunnel live in a flat world, so compare them only with each other.
- The simulated races are always dry.
- The camera has not been tested on a real race video yet, only on photos, on damaged copies of them and on a film made from them.
- In the live race your car never breaks down. The other cars can.
- Every new season changes the cars. The model needs a few races to notice.
- Team orders, damage and penalties are not modelled.
- The settings of the ranking model were chosen on 2016 to 2022. The simulator was improved while looking at races since 2024, so its numbers are a little too kind.

## Licence

The code is under the [MIT licence](LICENSE). Some things in this repository belong to others and keep their own terms:

| What | From | Licence |
|---|---|---|
| Race data in `web/data` and `results` | [OpenF1](https://openf1.org) and [Jolpica](https://github.com/jolpica/jolpica-f1), and for older seasons two copies of their results on Hugging Face ([1](https://huggingface.co/datasets/EduDevCommons/formula1-race-results), [2](https://huggingface.co/datasets/open-data-benchmarks/formula1-world-championship-history)) | CC BY-NC-SA 4.0, not for commercial use. The two copies are marked CC BY 4.0. |
| Photos in `web/samples` and in the pictures in `docs` | Wikimedia Commons | CC BY 4.0 or CC BY-SA 4.0, [credits for each one](https://anshumann7773.github.io/f1-race-vision/credits.html) |
| Font in `web/fonts` | Mona Sans | SIL Open Font License |
| 3D drawing in `web/lib` | three.js | MIT |

Not connected to Formula 1, the FIA or any team.

By Anshuman Chavan, developed with an AI coding assistant.
