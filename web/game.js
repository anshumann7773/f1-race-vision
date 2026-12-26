// The live race: the player sits on the pit wall and decides, lap by lap, when to stop and for which
// tyre. The race is computed ahead with a fixed seed. A stop computes it again: all laps before the
// stop stay exactly as they were, only what comes after them changes.
import { TYRES, drive, random, tyreLoss } from "./sim.js";

const NAME = ["Soft", "Medium", "Hard"],
  FEWEST = 3;
export const SPEEDS = { 1: 3, 2: 1.5, 4: 0.75 }; // seconds per lap

export class Game {
  constructor(race, driver, start, seed) {
    Object.assign(this, {
      race,
      driver,
      seed,
      undercut: null,
      plan: { start, stops: [] },
      lap: 0,
      news: [],
      told: new Set(),
    });
    this.compute();
  }

  compute() {
    this.record = [];
    this.finish = drive(this.race, random(this.seed), { [this.driver]: this.plan }, this.record);
  }

  get kinds() {
    return new Set([this.plan.start, ...this.plan.stops.map((s) => s.tyre)]).size;
  }

  // clock: laps since the start. The stop comes at the end of the lap that is being driven.
  stop(clock, tyre) {
    const lap = Math.floor(clock) + (clock % 1 > 0.9 ? 2 : 1),
      last = this.plan.stops.at(-1);
    if (last && lap - last.lap < FEWEST && lap !== last.lap) return null;
    if (lap >= this.race.total || !this.record[lap - 1]?.cars.some((c) => c.i === this.driver)) return null;
    if (last?.lap === lap) last.tyre = tyre;
    else this.plan.stops.push({ lap, tyre }); // changed your mind
    this.compute();
    return lap;
  }

  // Everything the pit wall can see after a lap.
  facts(lap) {
    const now = this.record[lap - 1],
      { race } = this;
    if (!now) return null;
    const place = now.cars.findIndex((c) => c.i === this.driver);
    if (place < 0) return { out: true };
    const me = now.cars[place],
      front = now.cars[place - 1],
      back = now.cars[place + 1],
      curve = race.tyres[TYRES[me.tyre]];
    const loss = race.pit.green * (now.state === "SC" ? race.pit.sc : now.state === "VSC" ? race.pit.vsc : 1);
    return {
      place: place + 1,
      me,
      state: now.state,
      loss,
      front: front && { d: race.drivers[front.i], gap: me.gap - front.gap, pit: front.pit },
      back: back && { d: race.drivers[back.i], gap: back.gap - me.gap, pit: back.pit },
      wear: ((tyreLoss(curve, me.age) - tyreLoss(curve, 0)) / 100) * race.base,
      after: now.cars.filter((c) => c.i !== this.driver && c.gap < me.gap + loss).length + 1,
    };
  }

  message(lap) {
    const text = this.think(lap);
    if (text) this.spoke = lap;
    return text;
  }

  // When nothing has happened for a while: who is getting closer?
  trend(lap, f) {
    const old = this.facts(lap - 3),
      closer = (now, then) => (now && then && now.d === then.d ? (then.gap - now.gap) / 3 : 0);
    const front = closer(f.front, old?.front),
      back = closer(f.back, old?.back);
    if (Math.max(front, back) < 0.08)
      return f.front
        ? `${f.front.d.last} stays ${f.front.gap.toFixed(1)} seconds ahead.`
        : `You lead by ${f.back ? f.back.gap.toFixed(1) : "many"} seconds.`;
    return front >= back
      ? `You are catching ${f.front.d.last}: ${front.toFixed(1)} seconds a lap.`
      : `${f.back.d.last} is catching you: ${back.toFixed(1)} seconds a lap.`;
  }

  // The duel with a neighbour, by the model learned from the real ones (web/undercut.js). It may
  // arrive later than the race or not at all, so nothing here depends on it.
  attack(f) {
    const { front } = f;
    if (!this.undercut || f.state || !front || front.gap > 2.5) return "";
    return ` Stop now and you get past in ${percent(this.undercut(front.gap, 1))}, if the answer comes a lap later.`;
  }

  defend(gap, f) {
    if (!this.undercut || f.state || gap > 5 || f.me.age < 6) return "";
    return ` Answer on this lap and the chance that they get past is ${percent(this.undercut(gap, 1))}. In three more laps it is ${percent(this.undercut(gap, 4))}.`;
  }

  // The neighbour of the lap before who has just stopped. The stop itself has already thrown them back.
  stopped(lap, side) {
    const then = this.facts(lap - 1)?.[side],
      now = then && this.record[lap - 1].cars.find((c) => this.race.drivers[c.i] === then.d);
    return now?.pit ? then : null;
  }

  // What the engineer says after a lap, the most important thing first. At most one message a lap.
  think(lap) {
    const f = this.facts(lap),
      front = this.stopped(lap, "front"),
      back = this.stopped(lap, "back"),
      before = this.record[lap - 2]?.state || "",
      { total, pit } = this.race,
      left = total - lap;
    const once = (key, text) => {
      if (this.told.has(key)) return null;
      this.told.add(key);
      return text;
    };
    if (!f) return null;
    if (f.out) return once("out", "The car has stopped. The race is over for you.");
    const seconds = (x) => `${Math.round(x)} seconds`;
    if (f.me.pit)
      return `Good stop. You are ${ordinal(f.place)}${f.front ? `, ${f.front.gap.toFixed(1)} seconds behind ${f.front.d.last}` : ""}.`;
    if (f.state === "SC" && before !== "SC")
      return `Safety car! A stop costs ${seconds(f.loss)} now instead of ${Math.round(pit.green)}.`;
    if (f.state === "VSC" && before !== "VSC")
      return `Virtual safety car. A stop costs ${seconds(f.loss)} now instead of ${Math.round(pit.green)}.`;
    if (!f.state && (before === "SC" || before === "VSC")) return "The track is clear. Racing again.";
    if (this.kinds < 2 && left <= 12)
      return once(
        left <= 4 ? "rule2" : "rule",
        left <= 4
          ? "Last chance for the second kind of tyre. Without it you are disqualified!"
          : "The rules ask for two kinds of tyre. You still need to stop.",
      );
    if (left === 5) return "Five laps to go.";
    if (front) return `${front.d.last}, ${front.gap.toFixed(1)} seconds ahead of you, was in the pits.`;
    if (back)
      return `${back.d.last}, ${back.gap.toFixed(1)} seconds behind you, was in the pits.${this.defend(back.gap, f)}`;
    if (f.wear > 1.5)
      return once(
        `worn${this.plan.stops.length}`,
        `These tyres are finished. They cost ${f.wear.toFixed(1)} seconds a lap.`,
      );
    if (f.wear > 0.8)
      return once(
        `old${this.plan.stops.length}`,
        `The tyres are going away. They cost ${f.wear.toFixed(1)} seconds a lap now.`,
      );
    if (f.front && f.front.gap < 1.2 && f.me.age > 8 && left > 8)
      return once(
        `stuck${f.front.d.code}${this.plan.stops.length}`,
        `You are stuck ${f.front.gap.toFixed(1)} seconds behind ${f.front.d.last}.${this.attack(f) || " An early stop could get you past."}`,
      );
    if (lap > 1 && lap - (this.spoke || 0) >= 4 && left > 1) return this.trend(lap, f);
    if (lap === 1)
      return f.place < this.race.drivers[this.driver].grid
        ? `Great start! You are ${ordinal(f.place)}.`
        : `You are ${ordinal(f.place)} after the first lap.`;
    return null;
  }

  // The race as it stands now, so that its end can be simulated with the computer on the pit wall.
  state(lap) {
    const now = this.record[lap - 1],
      drivers = this.race.drivers.map((d) => ({ ...d, out: true }));
    for (const { i, gap, tyre, age, stops, used } of now.cars)
      drivers[i] = { ...drivers[i], out: false, gap, tyre, age, stops, used };
    return {
      ...this.race,
      from: lap,
      form: this.race.form * Math.max(0.35, 1 - lap / this.race.total),
      state: now.state,
      drivers,
    };
  }

  // The end: the place, and how many of the computer's races ended worse. usual: its places.
  result(usual) {
    const last = this.record.at(-1).cars.findIndex((c) => c.i === this.driver),
      out = last < 0,
      unfair = !out && this.kinds < 2;
    const place = out || unfair ? null : last + 1,
      finished = usual.finished;
    // A breakdown says nothing about the strategy, so only races that were finished are compared.
    let worse = 0;
    if (place)
      for (let p = 0; p < usual.ended.length; p++)
        worse += p + 1 > place ? usual.ended[p] : p + 1 === place ? usual.ended[p] / 2 : 0;
    return { out, unfair, place, better: place && finished ? worse : null };
  }
}

const percent = (v) => `${Math.round(100 * v)}%`;
export const ordinal = (n) =>
  `${n}${[11, 12, 13].includes(n % 100) ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"}`;
export const tyreName = (t) => NAME[t];
