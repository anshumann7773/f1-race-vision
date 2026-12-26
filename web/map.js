// The map of pit stops: every lap for a stop and every order of tyres, raced against each other.
const NAME = ["Soft", "Medium", "Hard"],
  COLOUR = ["#e8404a", "#f0c02c", "#e4e7ea"],
  RUNS = 240,
  BATCH = 5;
const kinds = (bits) => (bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1);
const range = (from, to, step) =>
  Array.from({ length: Math.max(0, Math.floor((to - from) / step) + 1) }, (_, k) => from + k * step);

// One stop: a row for every order of tyres, a column for the lap of the stop.
export function oneStop(race, driver) {
  const from = race.from || 0,
    now = race.drivers[driver],
    first = Math.max(from + 1, 3),
    last = race.total - 3;
  const laps = range(first, last, Math.ceil((last - first + 1) / 30)),
    all = [0, 1, 2];
  const orders = from
    ? all.filter((t) => kinds(now.used | (1 << now.tyre) | (1 << t)) > 1).map((t) => [now.tyre, t])
    : [1, 0, 2].flatMap((a) => all.filter((b) => b !== a).map((b) => [a, b]));
  return {
    laps,
    orders,
    cells: orders.flatMap((order, y) =>
      laps.map((lap, x) => ({ x, y, plan: { start: order[0], stops: [{ lap, tyre: order[1] }] } })),
    ),
  };
}

// Two stops with one order of tyres: the first stop along the bottom, the second one up the side.
export function twoStops(race, driver, order) {
  const first = Math.max((race.from || 0) + 1, 3),
    last = race.total - 3,
    laps = range(first, last, Math.ceil((last - first + 1) / 15)),
    cells = [];
  laps.forEach((a, x) =>
    laps.forEach((b, y) => {
      if (y > x)
        cells.push({
          x,
          y,
          plan: {
            start: order[0],
            stops: [
              { lap: a, tyre: order[1] },
              { lap: b, tyre: order[2] },
            ],
          },
        });
    }),
  );
  return { laps, cells };
}

export function twoStopOrders(race, driver) {
  const all = [0, 1, 2],
    now = race.drivers[driver],
    from = race.from || 0,
    used = from ? now.used : 0;
  return (from ? [now.tyre] : all)
    .flatMap((a) => all.flatMap((b) => all.map((c) => [a, b, c])))
    .filter(([a, b, c]) => kinds(used | (1 << a) | (1 << b) | (1 << c)) > 1);
}

// Neighbouring laps can't be far apart, so each cell also listens to the cells beside it.
export function smooth(cells, flat) {
  const at = new Map(cells.map((c) => [`${c.x} ${c.y}`, c]));
  return cells.map((c) => {
    let sum = 0,
      weight = 0;
    for (const [dx, dy, w] of [
      [0, 0, 1],
      [1, 0, 0.5],
      [-1, 0, 0.5],
      ...(flat
        ? []
        : [
            [0, 1, 0.5],
            [0, -1, 0.5],
          ]),
    ]) {
      const o = at.get(`${c.x + dx} ${c.y + dy}`);
      if (o?.place) {
        sum += w * o.place;
        weight += w;
      }
    }
    return c.place ? sum / weight : null;
  });
}

// The laps around the best one that are almost as good.
export function window(values, best, room = 0.25) {
  let a = best,
    b = best;
  while (values[a - 1] && values[a - 1] <= values[best] + room) a--;
  while (values[b + 1] && values[b + 1] <= values[best] + room) b++;
  return [a, b];
}

// --- On the page ---
const $ = (id) => document.getElementById(id),
  f = (x) => x.toFixed(1);
let pool = null,
  turn = 0,
  seen = false,
  state = null,
  mode = 1,
  order = null,
  tools = null;
const known = new Map();

export function setupMap(given) {
  tools = given;
  new IntersectionObserver(
    ([e]) => {
      seen = e.isIntersecting;
      if (seen) start();
    },
    { rootMargin: "200px" },
  ).observe($("map"));
  $("map-one").onclick = () => choose(1);
  $("map-two").onclick = () => choose(2);
}

function choose(stops) {
  mode = stops;
  $("map-one").setAttribute("aria-pressed", stops === 1);
  $("map-two").setAttribute("aria-pressed", stops === 2);
  start();
}

// Called whenever something changed. The work only starts while the map can be seen.
export function showMap(race, driver, plan, past) {
  const key = JSON.stringify([race.id, driver, race.from, race.drivers.map((d) => d.grid), race.events]);
  if (state?.key !== key) {
    order = null;
    turn++;
  }
  state = { key, race, driver, plan, past };
  if (seen) start();
  else if (known.has(name())) draw();
}
const name = () => `${state.key} ${mode} ${mode === 2 ? order : ""}`;

const ask = (one, message) =>
  new Promise((done) => {
    one.onmessage = ({ data }) => done(data.result);
    one.postMessage(message);
  });

async function start() {
  if (!state) return;
  if (known.has(name())) return draw();
  pool ??= Array.from(
    { length: Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 2)) },
    () => new Worker("worker.js", { type: "module" }),
  );
  const mine = ++turn,
    { race, driver } = state;
  const race2 = async (plans, runs, each) => {
    // shares the plans among the workers
    const list = [...plans.entries()];
    await Promise.all(
      pool.map(async (one) => {
        await one.busy;
        while (list.length && mine === turn) {
          const part = list.splice(0, BATCH);
          one.busy = ask(one, { kind: "map", race, driver, options: { runs, seed: 9, plans: part.map(([, p]) => p) } });
          const found = await one.busy;
          if (mine === turn) part.forEach(([i], k) => each(i, found[k]));
        }
      }),
    );
  };
  if (mode === 2 && !order) {
    // which order of tyres suits two stops here?
    $("map-text").textContent = "Finding the tyres that suit two stops…";
    const from = race.from || 0,
      at = (part) => Math.round(from + part * (race.total - from)),
      found = [],
      orders = twoStopOrders(race, driver);
    await race2(
      orders.map(([a, b, c]) => ({
        start: a,
        stops: [
          { lap: at(0.32), tyre: b },
          { lap: at(0.66), tyre: c },
        ],
      })),
      80,
      (i, r) => (found[i] = r.place),
    );
    if (mine !== turn) return;
    order = orders[found.indexOf(Math.min(...found))];
    if (known.has(name())) return draw();
  }
  const map = mode === 1 ? oneStop(race, driver) : { ...twoStops(race, driver, order), order };
  known.set(name(), map);
  map.done = false;
  if (known.size > 24) known.delete(known.keys().next().value);
  const here = name();
  let wait = 0;
  draw();
  await race2(
    map.cells.map((c) => c.plan),
    RUNS,
    (i, r) => {
      Object.assign(map.cells[i], r);
      if (!wait)
        wait = setTimeout(() => {
          wait = 0;
          if (mine === turn) draw();
        }, 120);
    },
  );
  clearTimeout(wait);
  if (mine !== turn) {
    if (!map.done) known.delete(here);
    return;
  }
  map.done = true;
  draw();
}

const list = (tyres) => tyres.map((t, i) => (i ? NAME[t].toLowerCase() : NAME[t])).join(", then ");

function draw() {
  const map = known.get(name()),
    box = $("map"),
    { race, driver, plan, past } = state,
    d = race.drivers[driver];
  if (!map) return;
  const flat = mode === 1,
    w = Math.max(320, box.clientWidth),
    small = w < 700,
    values = smooth(map.cells, flat),
    ready = values.filter(Boolean);
  const low = Math.min(...ready),
    high = Math.max(low + 2, Math.min(low + 6, Math.max(...ready)));
  const n = map.laps.length,
    left = flat ? (small ? 52 : 168) : 46,
    wide = flat ? w - left : Math.min(w - left, 620),
    cw = wide / n,
    ch = flat ? (small ? 30 : 36) : Math.min(34, cw * 0.62);
  const rows = flat ? map.orders.length : n,
    tall = rows * ch,
    x = (c) => left + c.x * cw,
    y = (c) => (flat ? c.y : n - 1 - c.y) * ch;
  const shade = (v) =>
    v
      ? `color-mix(in oklab, var(--mark) ${f(100 * Math.max(0.05, 1 - (v - low) / (high - low)) ** 1.25)}%, #17191d)`
      : "#101215";
  const dots = (tyres, px, py) =>
    tyres
      .map((t, i) => `<circle cx="${px + i * 15}" cy="${f(py)}" r="5" fill="${COLOUR[t]}" stroke="rgb(0 0 0 / .28)"/>`)
      .join("");
  let svg = map.cells
    .map(
      (c, i) =>
        `<rect data-i="${i}" x="${f(x(c) + 0.75)}" y="${f(y(c) + 0.75)}" width="${f(cw - 1.5)}" height="${f(ch - 1.5)}" rx="2" style="fill:${shade(values[i])}"/>`,
    )
    .join("");
  if (flat)
    map.orders.forEach((o, k) => {
      svg +=
        dots(o, 6, (k + 0.5) * ch) + (small ? "" : `<text x="36" y="${f((k + 0.5) * ch + 4.5)}">${list(o)}</text>`);
    });
  const every = Math.max(1, Math.ceil((small ? 46 : 58) / cw));
  map.laps.forEach((lap, k) => {
    if (k % every) return;
    svg += `<text x="${f(left + (k + 0.5) * cw)}" y="${f(tall + 20)}" text-anchor="middle">${lap}</text>`;
    if (!flat) svg += `<text x="${left - 10}" y="${f((n - 1 - k + 0.5) * ch + 4.5)}" text-anchor="end">${lap}</text>`;
  });
  svg += `<text x="${f(left + wide)}" y="${f(tall + 40)}" text-anchor="end">${flat ? "Lap of the stop" : "Lap of the first stop"}</text>`;
  if (!flat) svg += `<text x="${left}" y="-10">Lap of the second stop</text>`;
  // Where your own strategy and the best cell lie.
  const ring = (c, colour, wider = 2.5) =>
    `<rect x="${f(x(c) - 0.5)}" y="${f(y(c) - 0.5)}" width="${f(cw + 1)}" height="${f(ch + 1)}" rx="3" fill="none" stroke="#fff" stroke-width="${wider + 3}"/><rect x="${f(x(c) - 0.5)}" y="${f(y(c) - 0.5)}" width="${f(cw + 1)}" height="${f(ch + 1)}" rx="3" fill="none" stroke="${colour}" stroke-width="${wider}"/>`;
  const stops = plan.stops.slice(past.length),
    tyres = [race.from ? d.tyre : plan.start, ...stops.map((s) => s.tyre)],
    same = (c) => [c.plan.start, ...c.plan.stops.map((s) => s.tyre)].join() === tyres.join();
  const away = (c) => c.plan.stops.reduce((sum, s, k) => sum + Math.abs(s.lap - stops[k].lap), 0),
    mine = map.cells.filter(same).sort((a, b) => away(a) - away(b))[0];
  if (mine) svg += ring(mine, "var(--ink)");
  const best = map.done ? map.cells[values.indexOf(low)] : null;
  if (best)
    svg += `<circle cx="${f(x(best) + cw / 2)}" cy="${f(y(best) + ch / 2)}" r="4.5" fill="#fff" pointer-events="none"/>`;
  box.innerHTML = `<svg viewBox="0 ${flat ? 0 : -26} ${w} ${f(tall + (flat ? 46 : 72))}" role="img" aria-label="Average finishing place for every ${flat ? "lap of a single stop" : "pair of laps with two stops"}">${svg}</svg>`;
  $("map-legend").innerHTML =
    `<span class="scale"><i></i>${ready.length ? `Average place ${f(low)} to ${f(high)}${Math.max(...ready) > high + 0.05 ? " and worse" : ""}` : "Average place"}</span><span class="spot">The best</span>${mine ? `<span class="ring">Your strategy</span>` : ""}`;
  $("map-text").textContent = map.done
    ? words(map, values, best, flat, d)
    : `Racing ${map.cells.length} strategies, ${RUNS} times each…`;
  const view = box.firstChild,
    cell = (e) => map.cells[e.target.dataset?.i];
  view.onpointermove = (e) => {
    const c = cell(e);
    if (!c?.place) return tools.tip("");
    tools.tip(
      `${NAME[c.plan.start]}, ${c.plan.stops.map((s) => `${NAME[s.tyre].toLowerCase()} from lap ${s.lap}`).join(", ")}<table><tr><td>Average place</td><td>${f(values[e.target.dataset.i])}</td></tr><tr><td>Podium</td><td>${tools.percent(c.podium)}</td></tr></table>`,
      e.clientX,
      e.clientY,
    );
  };
  view.onpointerleave = () => tools.tip("");
  view.onclick = (e) => {
    const c = cell(e);
    if (c) {
      tools.tip("");
      tools.use(c.plan);
    }
  };
}

function words(map, values, best, flat, d) {
  const laps = map.laps,
    low = values[map.cells.indexOf(best)];
  if (!flat)
    return `With ${list(map.order).toLowerCase()}, the best stops are around laps ${best.plan.stops[0].lap} and ${best.plan.stops[1].lap}. ${d.last} then finishes ${f(low)}th on average.`.replace(
      /(\d+\.\d)th/,
      "in place $1",
    );
  const row = laps.map((_, x) => values[best.y * laps.length + x]),
    [a, b] = window(row, best.x);
  return `${list(map.orders[best.y])} works best for ${d.last}, with the stop ${a === b ? `around lap ${laps[a]}` : `between laps ${laps[a]} and ${laps[b]}`}. The average place is then ${f(low)}. Press a field to use it.`;
}
