// Simulates a race lap by lap, thousands of times, with a different strategy each time if wanted.
// Runs in the browser and, for the tests on past races, in Node. All numbers it needs were learned
// in Python (strategy/) and arrive as one JSON object, the "race".

export const TYRES = ["SOFT", "MEDIUM", "HARD"];

// A fast random generator with a seed, so that every result can be repeated.
export function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rand) {
  return Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
}

function pick(shares, rand) {
  let left = rand() * (shares[0] + shares[1] + shares[2]);
  for (let i = 0; i < 2; i++) if ((left -= shares[i]) < 0) return i;
  return 2;
}

// Math.tanh is slow, and the simulation needs it a million times a second. A table with straight
// lines between its values is right to five digits.
const STEP = 256,
  FAR = 8,
  TANH = Float64Array.from({ length: 2 * FAR * STEP + 2 }, (_, i) => Math.tanh(i / STEP - FAR));
function tanh(x) {
  if (x >= FAR) return 1;
  if (x <= -FAR) return -1;
  const at = (x + FAR) * STEP,
    i = at | 0;
  return TANH[i] + (at - i) * (TANH[i + 1] - TANH[i]);
}

// The small neural network that has learned when teams stop (strategy/events.py: PitNet).
const flat = new WeakMap(); // its numbers in one row, which is faster to read
export function pitChance(net, x) {
  let numbers = flat.get(net);
  if (!numbers)
    flat.set(
      net,
      (numbers = Float64Array.from([net[1].b[0], ...net[0].b.flatMap((b, i) => [net[1].w[0][i], b, ...net[0].w[i]])])),
    );
  let sum = numbers[0];
  for (let at = 1; at < numbers.length;) {
    const out = numbers[at++];
    let h = numbers[at++];
    for (let j = 0; j < x.length; j++) h += numbers[at++] * x[j];
    sum += out * tanh(h);
  }
  return 1 / (1 + Math.exp(-sum));
}

// The order of the numbers has to be the same as in pit_facts() in strategy/events.py.
export function pitFacts(age, lap, total, oneKind, stops, tyre, neutral, wear, close) {
  const sc = neutral === "SC" ? 1 : 0,
    left = total - lap;
  return [
    age / 20,
    (age / total) * 2,
    left / total,
    Math.min(left, 15) / 15,
    oneKind ? 1 : 0,
    stops / 2,
    tyre === 0 ? 1 : 0,
    tyre === 2 ? 1 : 0,
    sc,
    neutral === "VSC" ? 1 : 0,
    wear,
    (sc * age) / 20,
    (close * age) / 20,
  ];
}

export function tyreLoss(curve, age) {
  const a = age / 10;
  return curve[0] + curve[1] * a + curve[2] * a * a;
}

// Drives one race. plans: {driver index: {start, stops: [{lap, tyre}]}}; everybody else follows the
// learned behaviour. If record is given, every lap of every car is written into it. follow counts how
// often one driver was in which place after each lap: {driver, counts}.
// race.events are safety cars that come for certain: [{lap, kind: "SC" or "VSC", laps: how long, if known}].
export function drive(race, rand, plans = {}, record = null, follow = null) {
  const { total, base, drivers, tyres, pit, passing, neutral, nets } = race;
  const from = race.from || 0,
    curves = TYRES.map((t) => tyres[t]),
    wear = curves.map((c) => c[1]);
  const cars = drivers.map((d, i) => {
    const plan = plans[i],
      start = race.start[d.grid > 10 ? 1 : 0];
    const tyre = from ? d.tyre : plan ? plan.start : pick(start, rand);
    return {
      i,
      d,
      tyre,
      plan,
      next: 0,
      pace: d.pace + normal(rand) * race.form, // how good the day is
      time: from ? d.gap : d.grid * 0.25, // seconds behind the first car at the start
      age: from ? d.age : 0,
      stops: from ? d.stops : 0,
      used: from ? d.used | (1 << tyre) : 1 << tyre,
      out: false,
      close: 0,
      lastPit: -9,
    };
  });
  if (from)
    for (const c of cars) if (c.plan) while (c.next < c.plan.stops.length && c.plan.stops[c.next].lap <= from) c.next++;
  let order = [...cars].filter((c) => !c.d.out).sort((a, b) => a.time - b.time);
  const gone = [];
  let state = race.state === "SC" || race.state === "VSC" ? race.state : "";
  let stateLeft = state ? 2 : 0,
    since = state ? 1 : 0; // laps still to come and laps already driven behind it

  for (let lap = from + 1; lap <= total; lap++) {
    if (stateLeft > 0 && --stateLeft === 0) state = "";
    const event = race.events?.find((e) => e.lap === lap);
    if (event) {
      state = event.kind;
      stateLeft = event.laps || Math.max(2, Math.round(neutral[state.toLowerCase()].laps));
      since = 0;
    } else if (!state && lap > 1 && lap < total - 1) {
      const r = rand();
      since = 0;
      if (r < neutral.sc.rate) {
        state = "SC";
        stateLeft = Math.max(2, Math.round(neutral.sc.laps * (0.6 + 0.8 * rand())));
      } else if (r < neutral.sc.rate + neutral.vsc.rate) {
        state = "VSC";
        stateLeft = Math.max(1, Math.round(neutral.vsc.laps * (0.5 + rand())));
      }
    }
    const factor = state === "SC" ? 1.4 : state === "VSC" ? 1.3 : 1;

    let ahead = null;
    for (const c of order) {
      if (rand() < c.d.retire / total) {
        c.out = true;
        c.lap = lap;
        gone.unshift(c);
        continue;
      }
      const before = c.time;
      c.close = ahead && before - ahead.before < 1.5 ? 1 : 0;
      c.gap = ahead ? before - ahead.before : 99;
      c.speed = c.pace + tyreLoss(curves[c.tyre], c.age);
      const slower = c.speed + tyres.fuel * (lap / total) + c.close * tyres.traffic + normal(rand) * race.noise;
      c.before = before;
      c.time += base * factor * (1 + (state ? 0 : slower) / 100) + (lap === 1 ? Math.abs(normal(rand)) * 1.2 : 0);

      // Stop at the end of this lap?
      let stop = -1;
      if (c.plan) {
        const s = c.plan.stops[c.next];
        if (s && lap >= s.lap && lap < total) {
          stop = s.tyre;
          c.next++;
        }
      } else if (lap < total && lap > 1) {
        const oneKind = (c.used & (c.used - 1)) === 0;
        let p = pitChance(
          nets.pit,
          pitFacts(c.age, lap, total, oneKind, c.stops, c.tyre, state, wear[c.tyre], c.close),
        );
        if (oneKind && total - lap <= 2) p = 1; // the rules ask for two kinds
        if (rand() < p) {
          const part = Math.min(4, Math.floor(((total - lap) * 5) / total));
          stop = pick(nets.next[part][oneKind ? 1 : 0][c.tyre], rand);
          if (oneKind && stop === c.tyre) stop = c.tyre === 2 ? 1 : 2;
        }
      }
      c.pitted = stop >= 0;
      if (c.pitted) {
        const cheaper = state === "SC" ? pit.sc : state === "VSC" ? pit.vsc : 1;
        const slow = rand() < 0.03 ? 3 + 8 * rand() : 0; // now and then a wheel gets stuck
        c.time += pit.green * cheaper + normal(rand) * pit.spread * 0.6 + slow;
        c.newTyre = stop;
      }
      ahead = c;
    }
    order = order.filter((c) => !c.out);

    // On the track a faster car still has to get past. In the pits it does not.
    for (let k = 1; k < order.length; k++) {
      const c = order[k];
      let j = k;
      while (j > 0) {
        const front = order[j - 1];
        if (c.time >= front.time) break;
        if (!front.pitted && !c.pitted) {
          const x =
            passing.base +
            passing.faster * Math.max(-3, Math.min(3, front.speed - c.speed)) +
            passing.gap * Math.min(1.5, Math.max(0, c.before - front.before));
          const p = lap === 1 ? 0.35 : state ? 0 : 1 / (1 + Math.exp(-x));
          if (rand() >= p) {
            c.time = front.time + 0.3 + 0.4 * rand();
            break;
          }
        }
        order[j - 1] = c;
        order[j] = front;
        j--;
      }
    }
    order.sort((a, b) => a.time - b.time);

    if (state === "SC" && since++ > 0) {
      // the field closes up, but not yet on the lap it comes out
      for (let k = 1; k < order.length; k++) {
        const most = order[k - 1].time + 0.9;
        if (order[k].time > most) order[k].time = Math.max(most, order[k].time - base * 0.35);
      }
    }
    for (const c of order) {
      if (c.pitted) {
        c.tyre = c.newTyre;
        c.used |= 1 << c.tyre;
        c.age = 0;
        c.stops++;
      } else c.age += state ? 0.5 : 1;
    }
    if (follow) {
      const k = order.findIndex((c) => c.i === follow.driver);
      if (k >= 0) follow.counts[lap * drivers.length + k]++;
    }
    if (record)
      record.push({
        lap,
        state,
        cars: order.map((c) => ({
          i: c.i,
          gap: c.time - order[0].time,
          tyre: c.tyre,
          age: c.age,
          pit: c.pitted,
          stops: c.stops,
          used: c.used,
        })),
      });
  }
  const finish = [...order, ...gone];
  for (const c of cars) if (c.d.out) finish.push(c);
  return finish;
}

// Many races at once. Returns the chances of every driver and the average finishing place.
// With follow, that driver also gets a trace: the usual place after every lap.
export function simulate(race, { runs = 2000, plans = {}, seed = 1, follow = -1 } = {}) {
  const n = race.drivers.length;
  const places = Array.from({ length: n }, () => new Float64Array(n)),
    stops = Array.from({ length: n }, () => new Float64Array(7)),
    done = new Float64Array(n),
    ended = Array.from({ length: n }, () => new Float64Array(n));
  const watch = follow >= 0 ? { driver: follow, counts: new Uint32Array((race.total + 1) * n) } : null;
  for (let run = 0; run < runs; run++) {
    const finish = drive(race, random(seed * 100003 + run), plans, null, watch);
    finish.forEach((c, place) => {
      places[c.i][place]++;
      if (!c.out && !c.d.out) {
        stops[c.i][Math.min(6, c.stops)]++;
        done[c.i]++;
        ended[c.i][place]++;
      }
    });
  }
  const upTo = (row, k) => row.slice(0, k).reduce((a, b) => a + b, 0) / runs;
  return race.drivers.map((d, i) => ({
    name: d.name,
    win: upTo(places[i], 1),
    podium: upTo(places[i], 3),
    points: upTo(places[i], 10),
    place: places[i].reduce((sum, count, p) => sum + count * (p + 1), 0) / runs,
    places: Array.from(places[i], (c) => c / runs),
    stops: done[i] ? stops[i].reduce((sum, count, k) => sum + count * k, 0) / done[i] : 0,
    stopShares: Array.from(stops[i], (c) => c / Math.max(1, done[i])),
    finished: done[i] / runs,
    ended: Array.from(ended[i], (c) => c / Math.max(1, done[i])),
    ...(i === follow ? { trace: trace(watch.counts, n) } : {}),
  }));
}

// From the counted places: the average and the middle half after every lap, among the races in which
// the car was still running. null where it never was.
function trace(counts, n) {
  const out = [];
  for (let lap = 0; lap * n < counts.length; lap++) {
    const row = counts.subarray(lap * n, (lap + 1) * n),
      all = row.reduce((a, b) => a + b, 0);
    if (!all) {
      out.push(null);
      continue;
    }
    const share = (part) => {
      // the place that this part of the races was ahead of
      let left = part * all;
      for (let k = 0; k < n; k++) {
        if (row[k] >= left) return k + 0.5 + left / row[k];
        left -= row[k];
      }
      return n;
    };
    out.push({ mean: row.reduce((sum, c, k) => sum + c * (k + 1), 0) / all, low: share(0.25), high: share(0.75) });
  }
  return out;
}

// The same race with one driver starting from another place. The cars in between move by one.
export function startFrom(race, driver, place) {
  const old = race.drivers[driver].grid;
  if (!place || place === old) return race;
  const moved = (d, i) =>
    i === driver
      ? place
      : d.grid > old && d.grid <= place
        ? d.grid - 1
        : d.grid < old && d.grid >= place
          ? d.grid + 1
          : d.grid;
  return { ...race, drivers: race.drivers.map((d, i) => ({ ...d, grid: moved(d, i) })) };
}

// Moves the drivers' paces until the simulated races agree with the ranking model, which knows more
// about who wins: it has learned from hundreds of races. `win` has each driver's chance. What the
// simulator adds is how a strategy changes it. Drivers without a real chance keep their pace.
export function anchor(race, win, { runs = 500, rounds = 14 } = {}) {
  const drivers = race.drivers.map((d) => ({ ...d })),
    sum = drivers.map(() => 0);
  for (let k = 0; k < rounds; k++) {
    const now = simulate({ ...race, drivers }, { runs, seed: 50 + k }),
      step = 1 / (1 + k / 4);
    drivers.forEach((d, i) => {
      d.pace += 0.4 * step * race.form * Math.log((now[i].win + 0.01) / (win[i] + 0.01));
      if (k >= rounds / 2) sum[i] += d.pace / (rounds - Math.ceil(rounds / 2));
    });
  }
  return { ...race, drivers: drivers.map((d, i) => ({ ...d, pace: +sum[i].toFixed(3) })) };
}

// Tries many strategies for one driver and sorts them by the average number of points.
const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
export function points(result) {
  return POINTS.reduce((sum, p, i) => sum + p * (result.places[i] || 0), 0);
}

export function possiblePlans(race, driver, step = 4) {
  const { total } = race,
    from = race.from || 0,
    now = race.drivers[driver],
    plans = [];
  const starts = from ? [now.tyre] : [0, 1, 2],
    used = from ? now.used : 0;
  const kinds = (list) => list.reduce((bits, t) => bits | (1 << t), used);
  const twoKinds = (bits) => (bits & (bits - 1)) !== 0;
  const first = Math.max(from + 1, 6),
    last = total - 5;
  // Every few laps, and the laps on which a safety car is known to come, because stops are cheaper then.
  const cheap = (race.events || []).flatMap((e) => [e.lap, e.lap + 1]);
  const laps = Array.from({ length: total }, (_, k) => k + 1).filter(
    (lap) => lap >= first && lap <= last && ((lap - first) % step === 0 || cheap.includes(lap)),
  );
  for (const start of starts) {
    if (from && twoKinds(kinds([start]))) plans.push({ start, stops: [] });
    for (const a of laps)
      for (const t of [0, 1, 2]) {
        if (twoKinds(kinds([start, t]))) plans.push({ start, stops: [{ lap: a, tyre: t }] });
        for (const b of laps)
          if (b >= a + 10 && ((b - a - 10) % (step * 2) < step || cheap.includes(b)))
            for (const u of [0, 1, 2])
              if (twoKinds(kinds([start, t, u])))
                plans.push({
                  start,
                  stops: [
                    { lap: a, tyre: t },
                    { lap: b, tyre: u },
                  ],
                });
      }
  }
  return plans;
}

// First a quick look at every plan by tyre wear alone, then full races for the best ones. With a
// final, the best three also try stops two laps earlier and later. Then the best few meet again in
// many more races, together with the plans in also: otherwise a lucky plan can beat a better one.
export function bestPlans(
  race,
  driver,
  { runs = 600, keep = 12, seed = 7, final = 0, finalRuns = 2500, also = [] } = {},
) {
  const { total, base, tyres, pit } = race,
    from = race.from || 0,
    now = race.drivers[driver];
  const price = (lap) => {
    // what a stop costs there, compared with a normal lap
    const event = (race.events || []).find((e) => lap >= e.lap && lap <= e.lap + 1);
    return event ? pit[event.kind.toLowerCase()] : 1;
  };
  const cost = (plan) => {
    let seconds = plan.stops.reduce((sum, s) => sum + pit.green * price(s.lap), 0),
      tyre = plan.start,
      age = from ? now.age : 0,
      k = 0;
    for (let lap = from + 1; lap <= total; lap++) {
      seconds += (base * tyreLoss(tyres[TYRES[tyre]], age)) / 100;
      age++;
      if (k < plan.stops.length && plan.stops[k].lap === lap) {
        tyre = plan.stops[k++].tyre;
        age = 0;
      }
    }
    return seconds;
  };
  const kind = (p) => [p.start, ...p.stops.map((s) => s.tyre)].join("-");
  const sorted = possiblePlans(race, driver)
    .map((p) => ({ plan: p, cost: cost(p) }))
    .sort((a, b) => a.cost - b.cost);
  const chosen = [],
    seen = {};
  for (const p of sorted) {
    // at most three timings per kind
    if ((seen[kind(p.plan)] = (seen[kind(p.plan)] || 0) + 1) <= 3) chosen.push(p);
    if (chosen.length >= keep) break;
  }
  const compare = (plans, runs, seed) =>
    plans
      .map((plan) => {
        const result = simulate(race, { runs, plans: { [driver]: plan }, seed })[driver];
        return { plan, points: points(result), result };
      })
      .sort((a, b) => b.points - a.points);
  let first = compare(
    chosen.map((c) => c.plan),
    runs,
    final ? seed + 1 : seed,
  );
  if (!final) return first;
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b),
    near = [];
  for (const { plan } of first.slice(0, 3))
    plan.stops.forEach((_, k) =>
      [-2, 2].forEach((by) => {
        const moved = { ...plan, stops: plan.stops.map((s, i) => (i === k ? { ...s, lap: s.lap + by } : s)) },
          laps = [from, ...moved.stops.map((s) => s.lap), total];
        if (
          laps.every((lap, i) => !i || lap > laps[i - 1]) &&
          ![...first.map((b) => b.plan), ...near].some((b) => same(b, moved))
        )
          near.push(moved);
      }),
    );
  first = [...first, ...compare(near, runs, seed + 1)].sort((a, b) => b.points - a.points);
  const finalists = first.slice(0, final).map((b) => b.plan);
  return compare([...finalists, ...also.filter((a) => !finalists.some((b) => same(a, b)))], finalRuns, seed);
}

// The race as it stood after a lap that was really driven, ready to be simulated from there on.
// The laps come from strategy/export.py: [driver, gap, tyre, age, stops, used, pace, pits].
export function continueFrom(race, laps, lap) {
  if (lap <= 0) return race;
  const drivers = race.drivers.map((d) => ({ ...d, out: true }));
  const now = laps[lap - 1],
    next = laps[lap];
  // With the field a lap apart, the leader is ahead by whole laps. Gaps already contain that.
  for (const [i, gap, tyre, age, stops, used, pace, pits] of now.cars) {
    const after = pits && next && next.cars.find((c) => c[0] === i);
    const fresh = after ? after[2] : tyre;
    drivers[i] = {
      ...drivers[i],
      out: false,
      gap,
      tyre: Math.min(fresh, 2),
      age: pits ? 0 : age + 1,
      stops,
      used: (used | (1 << Math.min(fresh, 2))) & 7,
      pace,
    };
  }
  return { ...race, from: lap, form: race.form * Math.max(0.35, 1 - lap / race.total), state: now.state, drivers };
}
