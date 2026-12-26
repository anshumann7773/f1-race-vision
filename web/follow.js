// Follows cars from frame to frame, times them at a line and works out who they were.
// The same methods as vision/track.py and vision/line.py, where they are explained. A test checks
// that both give the same answers.

export function overlap(a, b) {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]),
    h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - w * h);
}

const area = (b) => (b[2] - b[0]) * (b[3] - b[1]);

// How much of the smaller box lies in the other one.
export function within(a, b) {
  const o = overlap(a, b);
  return (o * (area(a) + area(b))) / (1 + o) / Math.min(area(a), area(b));
}

// Keeps the surest of the boxes on the same car. A box almost completely inside another is a part
// of that car. cars: [{box, score}], the surest first. Same as separate() in vision/detect.py.
export function separate(cars, same = 0.6, inside = 0.85) {
  const keep = [];
  for (const car of cars) {
    if (keep.every(({ box }) => overlap(box, car.box) <= same && within(box, car.box) <= inside)) keep.push(car);
  }
  return keep;
}

// Kalman filter. The four numbers of a box (centre and size) don't influence each other, so each
// has its own small filter: value, speed, and how unsure both are.
class Motion {
  constructor(box) {
    const c = centre(box),
      size = Math.max(c[2], c[3]);
    this.parts = c.map((value) => ({ value, speed: 0, a: (0.1 * size) ** 2, b: 0, d: (0.5 * size) ** 2 }));
  }
  get size() {
    return Math.max(this.parts[2].value, this.parts[3].value, 1);
  }
  get box() {
    const [x, y, w, h] = this.parts.map((p) => p.value),
      W = Math.max(w, 1) / 2,
      H = Math.max(h, 1) / 2;
    return [x - W, y - H, x + W, y + H];
  }
  predict() {
    const noise = (0.03 * this.size) ** 2;
    for (const p of this.parts) {
      p.value += p.speed;
      p.a += 2 * p.b + p.d + noise;
      p.b += p.d;
      p.d += noise;
    }
  }
  correct(box) {
    const noise = (0.05 * this.size) ** 2;
    centre(box).forEach((seen, i) => {
      const p = this.parts[i],
        miss = seen - p.value,
        ga = p.a / (p.a + noise),
        gb = p.b / (p.a + noise);
      p.value += ga * miss;
      p.speed += gb * miss;
      p.d -= gb * p.b;
      p.b *= 1 - ga;
      p.a *= 1 - ga;
    });
  }
}
const centre = ([x1, y1, x2, y2]) => [(x1 + x2) / 2, (y1 + y2) / 2, x2 - x1, y2 - y1];

export class Tracker {
  constructor({ sure = 0.5, unsure = 0.15, minOverlap = 0.2, forgetAfter = 30, confirmAfter = 3 } = {}) {
    Object.assign(this, { sure, unsure, minOverlap, forgetAfter, confirmAfter, tracks: [], next: 1 });
  }
  // Returns the cars seen in this frame as [track, index of the detection].
  update(boxes, scores) {
    for (const t of this.tracks) {
      t.motion.predict();
      t.missed++;
    }
    const found = [],
      used = new Set();
    let free = [...this.tracks];
    const pick = (low, high) => scores.map((s, i) => i).filter((i) => scores[i] >= low && scores[i] < high);
    for (const wanted of [pick(this.sure, Infinity), pick(this.unsure, this.sure)]) {
      const pairs = match(
        free.map((t) => t.motion.box),
        wanted.map((i) => boxes[i]),
        this.minOverlap,
      );
      const taken = new Set();
      for (const [a, b] of pairs) {
        const t = free[a],
          i = wanted[b];
        t.motion.correct(boxes[i]);
        t.score = scores[i];
        t.missed = 0;
        t.seen++;
        taken.add(a);
        used.add(i);
        found.push([t, i]);
      }
      free = free.filter((_, i) => !taken.has(i));
    }
    for (const i of pick(this.sure, Infinity))
      if (!used.has(i)) {
        const t = {
          id: this.next++,
          motion: new Motion(boxes[i]),
          score: scores[i],
          seen: 1,
          missed: 0,
          votes: null,
          get box() {
            return this.motion.box;
          },
        };
        this.tracks.push(t);
        found.push([t, i]);
      }
    this.tracks = this.tracks.filter((t) => t.missed <= (t.seen >= this.confirmAfter ? this.forgetAfter : 0));
    return found.filter(([t]) => t.seen >= this.confirmAfter);
  }
}

// Neighbouring frames look alike, so each counts as a fraction of new evidence.
export function vote(track, chances) {
  const logs = chances.map((c) => 0.2 * Math.log(Math.min(1, Math.max(1e-3, c))));
  track.votes = track.votes ? track.votes.map((v, i) => v + logs[i]) : logs;
  const top = Math.max(...track.votes),
    all = track.votes.map((v) => Math.exp(v - top)),
    sum = all.reduce((a, b) => a + b);
  return all.map((v) => v / sum);
}

// The pairs with the greatest overlap in total. There are few cars, so trying all ways is quick;
// pairs that don't touch are never tried.
function match(tracks, boxes, least) {
  const shared = tracks.map((t) => boxes.map((b) => overlap(t, b)));
  if (tracks.length * boxes.length > 100) return greedy(shared, least);
  let best = -1,
    answer = [];
  const reach = tracks.map((_, i) => Math.max(0, ...shared[i])).map((_, i, m) => m.slice(i).reduce((a, b) => a + b, 0));
  const taken = new Set(),
    now = [];
  (function go(i, sum) {
    if (sum + (reach[i] ?? 0) <= best) return;
    if (i === tracks.length) {
      best = sum;
      answer = [...now];
      return;
    }
    const order = shared[i]
      .map((s, j) => [s, j])
      .filter(([s, j]) => s > 0 && !taken.has(j))
      .sort((a, b) => b[0] - a[0]);
    for (const [s, j] of order) {
      taken.add(j);
      now.push([i, j]);
      go(i + 1, sum + s);
      now.pop();
      taken.delete(j);
    }
    go(i + 1, sum);
  })(0, 0);
  return answer.filter(([i, j]) => shared[i][j] >= least);
}
function greedy(shared, least) {
  const all = shared
    .flatMap((row, i) => row.map((s, j) => [s, i, j]))
    .filter(([s]) => s >= least)
    .sort((a, b) => b[0] - a[0]);
  const a = new Set(),
    b = new Set(),
    out = [];
  for (const [, i, j] of all)
    if (!a.has(i) && !b.has(j)) {
      a.add(i);
      b.add(j);
      out.push([i, j]);
    }
  return out;
}

export class TimingLine {
  constructor(start, end) {
    this.start = start;
    this.end = end;
    this.last = new Map();
    this.done = new Set();
  }
  update(tracks, time) {
    const [x1, y1] = this.start,
      [x2, y2] = this.end,
      crossed = [];
    for (const track of tracks) {
      const box = track.box,
        x = (box[0] + box[2]) / 2,
        y = box[3];
      const side = (x2 - x1) * (y - y1) - (y2 - y1) * (x - x1),
        before = this.last.get(track.id);
      this.last.set(track.id, [side, time]);
      if (!before || this.done.has(track.id) || before[0] * side > 0 || before[0] === 0) continue;
      const along = ((x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)) / ((x2 - x1) ** 2 + (y2 - y1) ** 2);
      if (along < -0.05 || along > 1.05) continue;
      crossed.push([track, before[1] + (before[0] / (before[0] - side)) * (time - before[1])]);
      this.done.add(track.id);
    }
    return crossed;
  }
}

export class Standings {
  // drivers: [[name, team]] in starting order
  constructor(drivers, { shortestLap = 50, stories = 24 } = {}) {
    Object.assign(this, { drivers, shortestLap, stories, recent: [], unknown: 0, teams: new Map() });
    for (const [name, team] of drivers) {
      if (!this.teams.has(team)) this.teams.set(team, [{ times: new Map(), likely: 0, last: null }]);
      this.teams.get(team)[0].times.set(name, []);
    }
  }
  add(team, time, cue = {}) {
    const pace = this.recent.length ? median(this.recent) : null,
      grown = [];
    for (const story of this.teams.get(team) || []) {
      [...story.times].forEach(([name, times], place) => {
        for (let [missed, chance] of this.laps(times, time, pace)) {
          if (!times.length)
            chance *= [...story.times].some(([n, t]) => n !== name && t.length) ? 1 : place ? 0.25 : 0.75;
          const next = new Map(story.times).set(name, [...times, ...Array(missed).fill(null), time]);
          grown.push({
            times: next,
            likely: story.likely + Math.log(chance) + Math.log(Math.max(cue[name] ?? 0.5, 1e-3)),
            last: name,
          });
        }
      });
    }
    if (!grown.length) {
      this.unknown++;
      return null;
    }
    grown.sort((a, b) => b.likely - a.likely);
    this.teams.set(team, grown.slice(0, this.stories));
    const { times, last } = grown[0],
      mine = times.get(last);
    if (mine.length > 1 && mine.at(-2) !== null) {
      this.recent.push(mine.at(-1) - mine.at(-2));
      if (this.recent.length > 15) this.recent.shift();
    }
    return last;
  }
  laps(times, now, pace) {
    if (!times.length) return [[0, 1]];
    const took = now - times.at(-1);
    if (took < this.shortestLap) return [];
    if (pace === null) return [[0, 0.1]];
    return [
      [0, 0.97],
      [1, 0.025],
      [2, 0.005],
    ].map(([missed, share]) => {
      const late = took - pace * (missed + 1);
      return [
        missed,
        share * ((0.93 * Math.exp(-Math.abs(late) / 1.5)) / 3 + (late > 10 && late < 50 ? 0.05 / 40 : 0) + 0.02 / 200),
      ];
    });
  }
  // [{name, laps, gap}], the leader first. gap is null where the camera missed the leader.
  order() {
    const times = new Map([...this.teams.values()].flatMap((stories) => [...stories[0].times]));
    const names = this.drivers
      .map(([n]) => n)
      .sort(
        (a, b) => times.get(b).length - times.get(a).length || (times.get(a).at(-1) ?? 0) - (times.get(b).at(-1) ?? 0),
      );
    const leader = times.get(names[0]);
    return names.map((name) => {
      const t = times.get(name),
        ahead = t.length ? leader[t.length - 1] : null;
      return { name, laps: t.length, gap: ahead === null || ahead === undefined ? null : t.at(-1) - ahead };
    });
  }
}
const median = (a) => {
  const s = [...a].sort((x, y) => x - y),
    m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
