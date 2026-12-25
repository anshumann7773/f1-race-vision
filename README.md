# Undercut

**[Try it in your browser](https://anshumann7773.github.io/f1-race-vision/)**

Take a Formula 1 car apart, then win a real race with it. The page starts with a 3D car whose parts you can try out one by one, and ends in a simulator that shows what another pit stop would have changed in any race of 2025 and 2026. Behind it are models trained on past races and an air flow calculated for this exact car. Everything runs in your browser.

![Driving, taking the car apart, blowing smoke over it, moving its wings, braking and using the battery](docs/opening.webp)

![The car in its own wind: smoke that follows the pointer](docs/car.jpg)

![Drawing a wing into the wind tunnel](docs/tunnel.jpg)

Then move a pit stop in a real race and see how the result changes.

![A safety car comes out, and the search finds the lap to stop on](docs/demo.gif)

A safety car on lap 14 ruins the real strategy: Hamilton's chance of winning falls from 7% to under 1%. Stopping behind it instead gives 14%.

The circuits are drawn in 3D with their real rises and falls (2.4 times higher than in reality, so that you can see them). The land between is filled in from the heights of the road. You can also ride along behind your driver.

![Behind Lewis Hamilton in Spa-Francorchamps](docs/behind.jpg)

**Show me how**, beside the simulator, works the controls for you in about a minute.

- **The car, part by part:** hold smoke into the wind, flatten the wings, look under the floor, brake from 320 to 80 km/h until the discs glow, spend the battery, wear out the tyres and follow another car.
- **Wind tunnel:** draw any shape, or your name, and a flow simulation on the graphics chip shows the air around it, with drag and downforce.
- **The undercut in slow motion:** choose the gap and how soon the rival answers. The seconds come from the tyre model of the chosen circuit.
- **Strategy:** drag pit stops, change tyres, or let it look for the best strategy. A link always leads back to exactly the race you set up. You can also take over a race in the middle, with the real gaps and tyres of that lap.
- **What if:** send out a safety car on any lap or start from another place. A chart shows, lap by lap, where your strategy gains and loses against the real one.
- **Race it live:** you are the pit wall. The race runs, and you decide when to stop and for which tyres. A link challenges a friend to the same race with the same luck.
- **Race of the day:** everybody gets the same race, driver and luck until midnight (UTC). The first try counts, and the result can be shared.
- **When to stop:** a map of one or two stops for every order of tyres and laps all through the race, each raced 240 times. It shows how wide the window for a stop is.
- **When an undercut works:** all 484 real ones since 2023 in one picture, by the gap and by how soon the car ahead answered, with a chance for any duel you set up. In the live race, the radio uses the same model to say when to attack and when to answer.
- **Whose strategy worked:** every real strategy of a race, raced again 2,000 times with the safety cars that really came, against the strategies the others used.
- **What decides at a circuit:** how fast each tyre wears there, what a stop costs, how hard it is to overtake and how often the safety car comes, against the rest of the season.
- **Save a video:** a square film of your race for posting, made in the browser.
- **Race:** how each driver's chance of winning changed, lap by lap, worked out without knowing the end.
- **Reasons:** what spoke for or against a driver before the start. The ranking model adds up its features, so its opinion can be taken apart exactly.
- **Title fight:** each driver's chance of becoming champion after every race of the season.
- **Rewrite the season:** all results of a year in one table. Change any of them, leave out a race or count by older points rules, and see who becomes champion. In 2025, one better result in any of 16 races would have made Verstappen champion.
- **Camera:** finds the cars in a photo, a video or your webcam, names the teams and times them at a line. The running order goes into the winning chances.
- **Questions:** a small vision-language model answers questions about the picture and reads car numbers. It runs on your own device, like everything else here.

All races of 2025 and 2026 are included.

![The undercut in slow motion, with two cars](docs/trick.jpg)

![A live race from the pit wall](docs/live.jpg)

![The map of pit stops for Lewis Hamilton in Spa-Francorchamps](docs/map.jpg)

![Tyre wear in Spa-Francorchamps, and the circuit against the others](docs/circuit.jpg)

![Why the model preferred Antonelli](docs/why.jpg)

![Every undercut since 2023 by gap and answer](docs/undercut.jpg)

![What every strategy was worth in Spa-Francorchamps](docs/calls.jpg)

![How the title fight of 2026 went](docs/title.jpg)

![All results of 2026 in one table, ready to be changed](docs/rewrite.jpg)

![Chances of winning during the race](docs/race.jpg)

![The camera names two Aston Martins and a Haas](docs/camera.jpg)

Photo: [Steffen Prößdorf](https://commons.wikimedia.org/wiki/File:2026-08-23_Motorsport,_Formel_1,_Gro%C3%9Fer_Preis_der_Niederlande_2026_STP_2912.jpg), CC BY-SA 4.0, with frames and names added.

## How good is it?

Every race was predicted by models that had learned only from earlier races. The error is the log loss: 0 is perfect, and being sure of the wrong winner costs the most.

| Before the start, 93 races since 2023 | Error | Favourite won |
|---|---:|---:|
| Ranking model | **1.13** | 58% |
| Chances by starting place | 1.39 | 60% |

The model does not pick more winners than "pole position wins". It knows better how sure to be. In 61 of the 93 races its favourite was on pole anyway. In the other 32, the favourite won 10 and pole won 12, which is too close to call. Most of the gain comes from 2023 and 2024. The settings of the model were checked again on 2014 to 2022 with 16 other choices, and none was clearly better.

The long runs from practice and the sprints were tested as an extra hint, corrected for tyre, tyre age and session ([race/practice.py](race/practice.py)). On 81 races the error went from 1.21 to 1.20 and the favourite won 53% instead of 54%. That can be luck (95% range of the gain: -0.02 to 0.03), so practice is not part of the model.

| During the race, 70 races since 2024 | Error |
|---|---:|
| Chances from before the start | 1.24 |
| Running order only, which a camera can see | 0.78 |
| Order and gaps | 0.77 |
| Simulator | 0.79 |
| Simulator and model together | **0.72** |

| Strategy, 70 races since 2024 | Undercut | Simple rule |
|---|---:|---:|
| Finishing place wrong by (average) | 2.03 | 2.26 (starting place) |
| Number of pit stops right | 52% | 43% (always the usual number) |
| Lap time on worn tyres wrong by | 0.88% | 0.92% (no wear) |

Does the simulator know a good strategy when it sees one? For 709 strategies in 41 dry races, every place it says a strategy was worth came with half a place in the real result (0.53, 95% range 0.26 to 0.81). Part of that may be drivers who had to stop because of damage. Whether some teams choose better than others stays open. In 2025 the teams were no further apart than with shuffled names. In 2026 they were (this happens by luck in 0.4% of the shuffles), with Mercedes in front, but one season out of two is not enough for a ranking.

| Undercuts, 334 duels in 58 races it had not seen | Error | Right |
|---|---:|---:|
| Gap and laps until the answer | **0.52** | 75% |
| Gap alone | 0.59 | 71% |
| Always the usual share | 0.70 | 52% |

The undercut model ([strategy/undercut.py](strategy/undercut.py)) is a logistic regression with three numbers. Tyre age, tyre kind, the circuit and a boosted forest were tried too, and none was clearly better. The laps until the answer are only known afterwards, so the page lets you choose them. The duels also check the simulator, which never learned from them: when the answer came on the next lap, 26% of its undercuts worked and 24% of the real ones. After two or three laps it was 43% against 46%, but after four to ten laps only 57% against 69%. Two possible reasons were tested on real laps and turned out wrong: easier overtaking in the simulator matched the real passes better but not the undercuts, and real teams don't visibly wait for a lap on which they rejoin on a free piece of track.

| Title, after every race of 2023 to 2026 | Undercut | Points only |
|---|---:|---:|
| Error | **0.51** | 0.57 |
| Favourite was the later champion | 83% | 81% |

Four seasons are few, and they differ. In 2025 the model saw the champion long before the points did (78% against 35%). In 2026 it was the other way round (55% against 91%): it took a while to trust Antonelli.

| Camera, 122 photos of 2026 cars | Result |
|---|---:|
| Right team, by a photographer it never saw | 96% |
| The same photos made small, blurred, dark and compressed, like in a video | 75% |
| Everyday pictures of cars taken for a racing car | 2 of 167 |
| Driver named by the car number, 84 photos | 15 right, 0 wrong, 69 not readable |

There are only 8 to 13 photos per team, so take the 96% as a first estimate. Small cars in the background are harder: where the page is less than half sure, it puts a question mark behind the name. It does not recognise drivers by their looks: with so few photos it only guessed. The car number helps when it is large enough to read. Otherwise the page shows both drivers of the team.

In a video, cars are small and smeared by their speed. A camera that had learned only from clear photos got 93% of those right, but only 15% of the damaged copies. So it now also learns from eight damaged copies of each photo ([vision/damage.py](vision/damage.py)). The price: of the everyday cars, damaged in the same way, it takes 4% for a racing car, and 15% when they are only 35 pixels wide.

For the winner alone, the simulator before the start is about as good as chances by starting place (1.32 against 1.34, a difference that could be luck). Nobody can test what would have happened with another strategy, so read those results as the model's opinion.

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

How safety cars behave was measured on real races, too. On the lap a safety car comes out, the field does not close up yet: on 22 occasions the cars far behind only began to catch up on the next lap, by about a third of a lap each time. A stop then costs 57% of its usual time (62% behind a virtual safety car), so there are two cheap laps to stop on, not one.

Three lessons from building the camera. Describing the cars with a network trained on captions (SigLIP 2) instead of pictures alone (DINOv2) lifted the right teams from 50% to about 80% with the same photos. And the smaller 16-bit versions of both networks gave wrong numbers on Apple's graphics chips, without any error, so the page uses versions that were checked against the processor. A third one: browsers skip parts of a video when its speed changes, so the page moves through a video picture by picture.

## Try it

The website needs no installation, only a local web server:

```
python -m http.server --directory web
```

Then open http://localhost:8000. To repeat the tests (Python 3.11 or newer, and Node 20 or newer):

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
node tools/car_triangles.mjs data/air   # the 3D car as triangles, needs Playwright and the local server on port 8123
python tools/air.py data/air        # the air around the car, needs numba, about an hour
node tools/side_view.mjs            # the two cars of the slow-motion undercut
python -m vision.photos             # free photos from Wikimedia Commons, slow because downloads are limited
python -m vision.learn              # teaches the camera the teams, about ten minutes
python -m vision.watch race.mp4     # the camera without the browser
```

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
