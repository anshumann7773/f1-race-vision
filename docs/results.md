# Results in detail

The short version is in the [README](../README.md#how-good-is-it).

Every race was predicted by models that had learned only from earlier races. The error is the log loss: 0 is perfect, and being sure of the wrong winner costs the most.

| Before the start, 93 races since 2023 | Error | Favourite won |
|---|---:|---:|
| Ranking model | **1.13** | 58% |
| Chances by starting place | 1.39 | 60% |

The model does not pick more winners than "pole position wins". Over all 93 races it knew better how sure to be. In 61 of the 93 races its favourite was on pole anyway. In the other 32, the favourite won 10 and pole won 12, which is too close to call. But 86% of the gain comes from 2023, when Verstappen won 19 of 22 races. In the 71 races since 2024 the error is 1.32 against 1.37, a gain that can be luck (0.05, 95% range -0.12 to 0.23), and pole won 42 of them against 35 for the favourite. The settings of the model were checked again on 2014 to 2022 with 16 other choices, and none was clearly better.

The long runs from practice and the sprints were tested as an extra hint, corrected for tyre, tyre age and session ([race/practice.py](../race/practice.py)). On 81 races the error went from 1.21 to 1.20 and the favourite won 53% instead of 54%. That can be luck (95% range of the gain: -0.02 to 0.03), so practice is not part of the model.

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

The undercut model ([strategy/undercut.py](../strategy/undercut.py)) is a logistic regression with three numbers. Tyre age, tyre kind, the circuit and a boosted forest were tried too, and none was clearly better. The laps until the answer are only known afterwards, so the page lets you choose them. The duels also check the simulator, which never learned from them: when the answer came on the next lap, 26% of its undercuts worked and 24% of the real ones. After two or three laps it was 43% against 46%, but after four to ten laps only 57% against 69%. Two possible reasons were tested on real laps and turned out wrong: easier overtaking in the simulator matched the real passes better but not the undercuts, and real teams don't visibly wait for a lap on which they rejoin on a free piece of track.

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

In a video, cars are small and smeared by their speed. A camera that had learned only from clear photos got 93% of those right, but only 15% of the damaged copies. So it now also learns from eight damaged copies of each photo ([vision/damage.py](../vision/damage.py)). The price: of the everyday cars, damaged in the same way, it takes 4% for a racing car, and 15% when they are only 35 pixels wide.

For the winner alone, the simulator before the start is about as good as chances by starting place (1.32 against 1.34, a difference that could be luck). Nobody can test what would have happened with another strategy, so read those results as the model's opinion.

## Safety cars

How safety cars behave was measured on real races, too. On the lap a safety car comes out, the field does not close up yet: on 22 occasions the cars far behind only began to catch up on the next lap, by about a third of a lap each time. A stop then costs 57% of its usual time (62% behind a virtual safety car), so there are two cheap laps to stop on, not one.

## Lessons from building the camera

Three lessons from building the camera. Describing the cars with a network trained on captions (SigLIP 2) instead of pictures alone (DINOv2) lifted the right teams from 50% to about 80% with the same photos. And the smaller 16-bit versions of both networks gave wrong numbers on Apple's graphics chips, without any error, so the page uses versions that were checked against the processor. A third one: browsers skip parts of a video when its speed changes, so the page moves through a video picture by picture.
