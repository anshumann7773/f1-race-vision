import { TYRES, continueFrom } from "./sim.js";
import { Track } from "./track.js";
import { World } from "./world.js";
import { day, drawing, pickDriver, pickRace, place, setupPicker } from "./picker.js";
import { paintOf } from "./teams.js";
import { drawPlaces, drawRiver } from "./charts.js";
import { raceChanged, setupCamera } from "./camera.js";
import { orderChances } from "./live.js";
import { showProof } from "./proof.js";

const $ = (id) => document.getElementById(id);
const COLOUR = ["var(--soft)", "var(--medium)", "var(--hard)", "var(--wet)"];
const NAME = ["Soft", "Medium", "Hard", "Rain"];
const SECONDS_PER_LAP = 6, SECONDS_BEHIND = 34;                        // slower when riding along
const FAST_RUNS = 250, FULL_RUNS = 2500;
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

const app = { site: null, driver: 0, from: 0, plan: null, show: "plan", clock: 0, playing: !calm, record: null, seed: 3 };

// The circuit in 3D, or flat where the browser has no WebGL.
let world = null, track = null;
try { world = new World($("track"), $("labels")); } catch { track = new Track($("track")); $("views").hidden = true; }

// --- The simulations run in the background. Only the newest answer of each kind counts. ---
const worker = new Worker("worker.js", { type: "module" });
const second = new Worker("worker.js", { type: "module" });          // for the slow search, so that dragging never waits for it
const waiting = new Map(), newest = {};
let counter = 0;
worker.onmessage = second.onmessage = ({ data }) => { waiting.get(data.id)?.(data.result); waiting.delete(data.id); };
function work(slot, message) {
  const id = ++counter;
  newest[slot] = id;
  (slot === "best" ? second : worker).postMessage({ id, ...message });
  return new Promise((done) => waiting.set(id, (result) => newest[slot] === id && done(result)));
}

// --- Loading a race ---
async function loadRace(id, wanted) {
  const answer = await fetch(`data/${id}.json`);
  if (!answer.ok) { $("verdict").textContent = "This race could not be loaded. Reload the page to try again."; return; }
  const code = wanted?.driver || app.site?.race.drivers[app.driver].code;
  const site = await answer.json();
  app.site = site;
  const { drivers } = site.race;
  const teams = {};
  for (const d of drivers) d.second = (teams[d.team] = (teams[d.team] || 0) + 1) === 2;
  const same = drivers.findIndex((d) => d.code === code);
  app.driver = same >= 0 ? same : drivers.findIndex((d) => d.finish === 1);
  $("race-button").innerHTML = `${drawing(site.outline.filter((_, i) => i % 3 === 0), 58, 44)}<span><b>${site.race.name.replace("Grand Prix", "GP")}</b><span>${day(site.date)}</span></span>`;
  $("from").max = site.race.total - 6;
  $("from").style.width = `calc(${(100 * (site.race.total - 6)) / site.race.total}% + 18px)`;       // so that the handle stands at its lap
  (world || track).setOutline(site.outline);
  buildTower();
  drawRiver($("river"), site, { onPick: takeOver, moment: $("moment") });
  const winner = drivers.find((d) => d.finish === 1);
  $("river-title").textContent = `How ${winner.last} won in ${site.place}`;
  chooseDriver(wanted);
  raceChanged();
}

function chooseDriver(wanted) {
  const d = app.site.race.drivers[app.driver], paint = paintOf(d.team, Number(String(app.site.race.id).slice(0, 4)));
  for (const [name, value] of [["--floor", paint.floor], ["--on", paint.text], ["--mark", paint.mark]]) document.documentElement.style.setProperty(name, value);
  document.querySelector("meta[name=theme-color]").content = paint.floor;
  world?.setDriver(d.number, paint);
  $("driver-button").innerHTML = `<strong>${d.number}</strong><span><b><span class="first">${d.first} </span>${d.last}</b><span>${d.teamName}</span></span>`;
  app.from = Math.min(wanted?.from || 0, app.site.race.total - 6);
  $("from").value = app.from;
  app.plan = copy(app.site.plans[app.driver]) || { start: 1, stops: [{ lap: Math.round(app.site.race.total * 0.42), tyre: 2 }] };
  if (wanted?.plan) app.plan = wanted.plan;
  drawStrip($("real-strip"), app.site.plans[app.driver] || rainPlan(), false);
  $("copy-real").disabled = !app.site.plans[app.driver];
  changed();
}

const copy = (x) => (x ? JSON.parse(JSON.stringify(x)) : null);

function rainPlan() {
  const plan = { start: 3, stops: [] };
  let last = null;
  app.site.laps.forEach(({ cars }, i) => {
    const car = cars.find((c) => c[0] === app.driver);
    if (!car) return;
    if (last === null) plan.start = car[2];
    else if (car[2] !== last.tyre || last.pits) plan.stops.push({ lap: i, tyre: car[2] });
    last = { tyre: car[2], pits: car[7] };
  });
  return plan;
}

function takeOver(lap) {
  $("from").value = lap;
  app.from = +$("from").value;
  // Up to this lap everything is as it was. Later stops of the plan stay.
  const real = app.site.plans[app.driver];
  if (real) {
    const later = app.plan.stops.filter((s) => s.lap > app.from);
    app.plan = { start: real.start, stops: [...copy(real.stops.filter((s) => s.lap <= app.from)), ...later] };
  }
  changed();
  $("strategy").scrollIntoView();
}

// --- The strategy strip ---
function drawStrip(box, plan, editable) {
  const total = app.site.race.total, edges = [0, ...plan.stops.map((s) => s.lap), total];
  const tyres = [plan.start, ...plan.stops.map((s) => s.tyre)];
  box.replaceChildren();
  tyres.forEach((tyre, k) => {
    const stint = document.createElement("button");
    const past = editable && app.from > 0 && edges[k] < app.from;
    stint.type = "button";
    stint.className = "stint" + (k === tyres.length - 1 ? " last" : "") + (editable && edges[k + 1] <= app.from ? " past" : "");
    stint.disabled = !editable || past;
    stint.style.cssText = `left:${(edges[k] / total) * 100}%;width:${((edges[k + 1] - edges[k]) / total) * 100}%;--t:${COLOUR[tyre]}`;
    const laps = edges[k + 1] - edges[k];
    stint.innerHTML = `<span>${NAME[tyre]}<i>${laps} laps</i></span>`;
    stint.setAttribute("aria-label", `${NAME[tyre]} tyres for ${laps} laps${stint.disabled ? "" : ". Press to change the tyre"}`);
    if (!editable) stint.tabIndex = -1;
    stint.onclick = () => {
      const next = (tyre + 1) % 3;
      if (k === 0) app.plan.start = next; else app.plan.stops[k - 1].tyre = next;
      changed();
      $("strip").querySelectorAll(".stint")[k]?.focus();
    };
    box.append(stint);
  });
  if (editable) plan.stops.forEach((stop, k) => box.append(stopHandle(box, stop, k)));
}

function stopHandle(box, stop, k) {
  const handle = document.createElement("button"), total = app.site.race.total;
  handle.type = "button";
  handle.className = "stop";
  handle.disabled = stop.lap <= app.from;
  handle.style.left = `${(stop.lap / total) * 100}%`;
  handle.innerHTML = `<b>Lap ${stop.lap}</b>`;
  handle.setAttribute("aria-label", `Pit stop after lap ${stop.lap}. Arrow keys move it, Delete removes it`);
  const move = (lap, final) => {
    const stops = app.plan.stops, low = Math.max(app.from, stops[k - 1]?.lap ?? 0) + 1, high = (stops[k + 1]?.lap ?? total) - 1;
    lap = Math.max(low, Math.min(high, lap));
    if (lap === stops[k].lap && !final) return;
    stops[k].lap = lap;
    changed(!final);
  };
  handle.onpointerdown = (e) => {
    e.preventDefault();
    const rect = box.getBoundingClientRect();
    const lapAt = (e) => Math.round(((e.clientX - rect.left) / rect.width) * total);
    const drag = (e) => move(lapAt(e), false);
    const drop = (e) => {
      removeEventListener("pointermove", drag); removeEventListener("pointerup", drop); removeEventListener("pointercancel", drop);
      if (e.clientY < rect.top - 90 || e.clientY > rect.bottom + 90) { app.plan.stops.splice(k, 1); changed(); } else move(app.plan.stops[k].lap, true);
    };
    addEventListener("pointermove", drag); addEventListener("pointerup", drop); addEventListener("pointercancel", drop);
  };
  handle.ondblclick = () => { app.plan.stops.splice(k, 1); changed(); };
  handle.onkeydown = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, PageDown: -5, PageUp: 5 }[e.key];
    if (step) { e.preventDefault(); move(stop.lap + step, true); }
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); app.plan.stops.splice(k, 1); changed(); }
    $("strip").querySelectorAll(".stop")[k]?.focus();
  };
  return handle;
}

function addStop() {
  const total = app.site.race.total, edges = [app.from, ...app.plan.stops.map((s) => s.lap).filter((l) => l > app.from), total];
  let widest = 0;
  for (let i = 1; i < edges.length - 1; i++) if (edges[i + 1] - edges[i] > edges[widest + 1] - edges[widest]) widest = i;
  const lap = Math.round((edges[widest] + edges[widest + 1]) / 2);
  app.plan.stops.push({ lap, tyre: 2 });
  app.plan.stops.sort((a, b) => a.lap - b.lap);
  changed();
}

// --- Simulating and showing the outcome ---
const current = () => continueFrom(app.site.race, app.site.laps, app.from);
const legal = (plan) => new Set([plan.start, ...plan.stops.map((s) => s.tyre)]).size > 1;

async function changed(dragging = false) {
  drawStrip($("strip"), app.plan, true);
  showFrom();
  $("add-stop").disabled = app.plan.stops.length >= 4;
  const race = current(), plans = { [app.driver]: app.plan }, real = app.site.plans[app.driver];
  if (!dragging) { showOnTrack(race, plans); remember(); showPlans(); }
  for (const runs of dragging ? [FAST_RUNS] : [FAST_RUNS, FULL_RUNS]) {
    const mine = await work("mine", { kind: "simulate", race, options: { runs, plans, seed: app.seed } });
    const theirs = real && await work("theirs", { kind: "simulate", race, options: { runs, plans: { [app.driver]: real }, seed: app.seed } });
    outcome(mine, theirs, runs);
  }
}

function showFrom() {
  $("from-text").textContent = app.from ? `after lap ${app.from}` : "before the start";
  $("from-text").style.left = `${(100 * app.from) / app.site.race.total}%`;
  $("from-text").style.transform = `translateX(-${Math.min(100, (160 * app.from) / app.site.race.total)}%)`;
}

const percent = (x) => (x > 0 && x < 0.01 ? "under 1%" : `${Math.round(x * 100)}%`);

function outcome(all, realAll, runs) {
  app.shown = [all, realAll, runs];
  const d = app.site.race.drivers[app.driver], mine = all[app.driver], real = realAll?.[app.driver];
  const [goal, words] = mine.win > 0.02 || real?.win > 0.02 ? ["win", "wins"] : mine.podium > 0.03 || real?.podium > 0.03 ? ["podium", "finishes on the podium"] : ["points", "scores points"];
  const same = JSON.stringify(app.plan) === JSON.stringify(app.site.plans[app.driver]), notes = [];
  if (!legal(app.plan)) notes.push("The rules ask for two kinds of dry tyres. This strategy uses only one.");
  if (app.site.wet > 0.05) notes.push("It rained in this race. The simulation is always dry.");
  if (!notes.length) notes.push(d.retired ? `In reality ${d.last} retired.` : `In reality ${d.last} finished ${place(d.finish)}.`);
  const then = real && !same ? ` With the real strategy it is <b>${percent(real[goal])}</b>.` : "";
  $("verdict").innerHTML = `<strong class="figure">${percent(mine[goal]).replace("under ", "<")}</strong><span>is the chance that ${d.last} ${words}${same ? " with the real strategy" : ""}.${then}</span><small>${notes.join(" ")}</small>`;
  $("places-title").textContent = `Where ${d.last} finishes`;
  drawPlaces($("places"), mine, real, tip);
  $("places-legend").innerHTML = `<span style="--k:var(--mark)">Your strategy</span>` + (real ? `<span class="tick" style="--k:var(--ink)">The real strategy</span>` : "") + `${runs.toLocaleString("en")} simulated races each. The last places are mostly cars that retired.`;
}

// --- The best strategies, searched for in the background ---
function search() {
  const key = `${app.site.race.id} ${app.driver} ${app.from}`, driver = app.driver, from = app.from;
  if (app.search?.key === key) return app.search.found;
  const past = from ? app.plan.stops.filter((s) => s.lap <= from) : [], start = app.plan.start;
  const found = work("best", { kind: "best", race: current(), driver, options: { runs: 700, seed: app.seed } })
    .then((best) => best.map((b) => ({ ...b, plan: { start: from ? start : b.plan.start, stops: [...past, ...b.plan.stops] } })));
  app.search = { key, found };
  $("plans").innerHTML = `<p class="empty">Racing about a dozen strategies against each other…</p>`;
  return found;
}

async function showPlans() {
  const found = search(), best = await found;
  if (app.search.found !== found) return;
  const box = $("plans"), now = JSON.stringify(app.plan);
  box.innerHTML = `<div class="plan plan-head"><span>Press one to use it</span><span>Points</span><span>Wins</span></div>`;
  for (const b of best.slice(0, 7)) {
    const row = document.createElement("button");
    row.type = "button"; row.className = "plan";
    row.setAttribute("aria-pressed", JSON.stringify(b.plan) === now);
    const strip = document.createElement("div");
    strip.className = "strip small";
    drawStrip(strip, b.plan, false);
    strip.querySelectorAll("button").forEach((s) => s.replaceWith(Object.assign(document.createElement("i"), { className: s.className, style: s.style.cssText })));
    row.append(strip);
    row.insertAdjacentHTML("beforeend", `<b>${b.points.toFixed(1)}</b><span>${percent(b.result.win).replace("under ", "<")}</span>`);
    row.setAttribute("aria-label", `Use ${describe(b.plan)}: ${b.points.toFixed(1)} points on average`);
    row.onclick = () => { app.plan = copy(b.plan); changed(); };
    box.append(row);
  }
  box.insertAdjacentHTML("beforeend", `<p class="plans-note">Average points for the finishing place. Differences below about half a point are chance.</p>`);
}

async function findBest() {
  const button = $("best");
  button.disabled = true; button.textContent = "Searching…";
  const found = search(), best = await found;
  button.disabled = false; button.textContent = "Find the best";
  if (app.search.found !== found) return;
  app.plan = copy(best[0].plan);
  changed();
}

// --- The address of the page always leads back to what is shown ---
const LETTERS = "SMHR";
const written = (plan) => LETTERS[plan.start] + plan.stops.map((s) => s.lap + LETTERS[s.tyre]).join("");
function remember() {
  const q = new URLSearchParams({ race: app.site.race.id, driver: app.site.race.drivers[app.driver].code });
  if (JSON.stringify(app.plan) !== JSON.stringify(app.site.plans[app.driver])) q.set("plan", written(app.plan));
  if (app.from) q.set("from", app.from);
  history.replaceState(null, "", `?${q}${location.hash}`);
}
function asked() {
  const q = new URLSearchParams(location.search), parts = [...(q.get("plan") || "").matchAll(/(\d*)([SMHR])/g)];
  const plan = parts.length && !parts[0][1] ? { start: LETTERS.indexOf(parts[0][2]), stops: parts.slice(1, 5).map((p) => ({ lap: +p[1], tyre: LETTERS.indexOf(p[2]) })) } : null;
  const rising = plan?.stops.every((s, i) => s.lap > (plan.stops[i - 1]?.lap || 0));
  return { race: q.get("race"), driver: q.get("driver"), from: parseInt(q.get("from")) || 0, plan: rising ? plan : null };
}

const describe = (p) => [NAME[p.start], ...p.stops.map((s) => `${NAME[s.tyre]} from lap ${s.lap}`)].join(", ");

// --- The race on the track ---
function realRecord() {
  return app.site.laps.map(({ state, cars }, i) => ({ lap: i + 1, state, cars: cars.map(([i, gap, tyre, age, , , , pit]) => ({ i, gap, tyre, age, pit })) }));
}

async function showOnTrack(race, plans) {
  if (app.show === "real") {
    app.record = realRecord(); app.base = 0;
    $("play-note").textContent = "From the official timing.";
  } else {
    const { record } = await work("show", { kind: "show", race, options: { seed: app.seed * 7919, plans } });
    app.record = [...realRecord().slice(0, app.from), ...record]; app.base = app.from;
    $("play-note").textContent = "One of many simulated races.";
  }
  app.clock = app.show === "real" ? 0 : Math.max(0, app.from - 1);
}

function buildTower() {
  $("tower").innerHTML = app.site.race.drivers.map((d) => `<li style="--c:${d.colour}"><span class="no"></span><span class="bar"></span><span class="code">${d.code}</span><span class="gap"></span><span class="dot"></span></li>`).join("");
  $("tower").style.setProperty("--count", app.site.race.drivers.length);
}

let before = performance.now(), towerLap = -1;
function frame(now) {
  const step = Math.min(0.1, (now - before) / 1000);
  before = now;
  if (app.record?.length) {
    const last = app.record.length;
    if (app.playing) app.clock += step / (world?.mode === "car" ? SECONDS_BEHIND : SECONDS_PER_LAP);
    if (app.clock > last + 1.5) app.clock = app.show === "real" ? 0 : app.base;
    const clock = Math.min(app.clock, last), lap = Math.floor(clock), part = clock - lap;
    const first = new Map(app.record[0].cars.map((c) => [c.i, c.tyre]));
    const start = app.site.race.drivers.map((d, i) => ({ i, gap: d.grid * 0.25, tyre: first.get(i) }));
    const a = lap ? app.record[lap - 1].cars : start, b = (app.record[lap] || app.record[last - 1]).cars;
    const base = app.site.race.base, cars = [];
    const next = new Map(b.map((c) => [c.i, c]));
    a.forEach((car, place) => {
      const to = next.get(car.i);
      if (!to) return;                                          // out of the race
      const gap = car.gap + (to.gap - car.gap) * part, d = app.site.race.drivers[car.i];
      cars.push({ progress: clock - gap / base, colour: d.colour, tyre: to.tyre, me: car.i === app.driver, label: d.code });
    });
    if (app.inView) {
      if (world) world.draw(cars, step); else track.draw(cars.map((c, i) => ({ ...c, label: c.me || !i ? c.label : "" })).reverse().sort((x, y) => x.me - y.me));
      $("axis").style.setProperty("--at", `${Math.min(100, (100 * clock) / app.site.race.total)}%`);
    }
    if (lap !== towerLap || app.fresh !== app.record) { towerLap = lap; app.fresh = app.record; updateTower(a, lap); }
  }
  requestAnimationFrame(frame);
}

const narrow = matchMedia("(max-width: 1020px)");
function spot(place) {                                                 // two columns on small screens
  const half = Math.ceil(app.site.race.drivers.length / 2), right = narrow.matches && place >= half;
  return `translate(${right ? "calc(100% + 20px)" : "0"}, calc(var(--row) * ${right ? place - half : place}))`;
}

function updateTower(cars, lap) {
  $("tower-lap").textContent = `Lap ${Math.min(lap + 1, app.site.race.total)} of ${app.site.race.total}`;
  const state = lap ? app.record[lap - 1].state : "";
  $("tower-state").textContent = { SC: "Safety car", VSC: "Virtual safety car", RED: "Red flag" }[state] || "";
  const rows = [...$("tower").children], seen = new Set();
  cars.forEach((car, place) => {
    seen.add(car.i);
    const row = rows[car.i], gap = place && lap ? car.gap : 0;
    row.className = car.i === app.driver ? "me" : "";
    row.style.transform = spot(place); row.style.opacity = 1;
    row.children[0].textContent = place + 1;
    row.children[3].textContent = place && lap ? (gap > app.site.race.base ? `+${Math.floor(gap / app.site.race.base)} lap` : `+${gap.toFixed(1)}`) : "";
    row.children[4].style.setProperty("--t", COLOUR[car.tyre] || "transparent");
  });
  let place = cars.length;
  rows.forEach((row, i) => {
    if (seen.has(i)) return;
    row.style.transform = spot(place++); row.style.opacity = 0.45;
    row.className = i === app.driver ? "me" : "";
    row.children[0].textContent = ""; row.children[3].textContent = "out";
  });
}

// The circuit goes into the space that the words and the order leave free.
function setSpace() {
  const stage = $("strategy").getBoundingClientRect(), rect = (s) => document.querySelector(s).getBoundingClientRect(), deck = rect(".deck"), intro = rect(".intro"), high = deck.top - stage.top;
  if (narrow.matches) $("strategy").style.setProperty("--canvas", `${high}px`); else $("strategy").style.removeProperty("--canvas");
  const rows = app.site?.race.drivers.length || 22;
  document.querySelector(".tower").style.setProperty("--row", narrow.matches ? "26px" : `${Math.max(17, Math.min(25, (high - 76 - 64) / rows))}px`);
  const view = world || track;
  view.resize();
  if (narrow.matches) return view.setFree({ x: 26, y: intro.bottom - stage.top + 34, w: stage.width - 52, h: deck.top - intro.bottom - 60 });
  const left = intro.right + 6, right = rect(".tower").left - 34;
  view.setFree({ x: left, y: 92, w: right - left, h: high - 92 - 34 });
}

// --- One tooltip for all charts ---
function tip(html, x, y) {
  const box = $("tip");
  box.hidden = !html;
  if (!html) return;
  box.innerHTML = html;
  const w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, x + 16 + w > innerWidth ? x - w - 16 : x + 16))}px`;
  box.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, y - h / 2))}px`;
}

let width = innerWidth;
addEventListener("resize", () => {
  if (!app.site) return;
  setSpace();
  towerLap = -1;
  if (innerWidth === width) return;
  width = innerWidth;
  drawRiver($("river"), app.site, { onPick: takeOver, moment: $("moment") });
  if (app.shown) outcome(...app.shown);
});

// --- Buttons ---
setupPicker();
$("race-button").onclick = () => pickRace(races, app.site.race.id, (id) => loadRace(id));
$("driver-button").onclick = () => pickDriver(app.site.race.drivers, Number(String(app.site.race.id).slice(0, 4)), app.driver, (i) => { app.driver = i; chooseDriver(); });
$("share").onclick = async () => {
  try { await navigator.clipboard.writeText(location.href); $("share").textContent = "Link copied"; } catch { $("share").textContent = "Copy it from the address bar"; }
  setTimeout(() => ($("share").textContent = "Copy link"), 2000);
};
$("real-strip").onpointerdown = (e) => {                               // go to a lap of the race that is shown
  const box = $("real-strip").getBoundingClientRect(), to = (e) => (app.clock = Math.max(0, Math.min(0.999, (e.clientX - box.left) / box.width)) * app.site.race.total);
  const stop = () => { removeEventListener("pointermove", to); removeEventListener("pointerup", stop); removeEventListener("pointercancel", stop); };
  to(e); addEventListener("pointermove", to); addEventListener("pointerup", stop); addEventListener("pointercancel", stop);
};
for (const [id, mode] of [["view-circuit", "circuit"], ["view-car", "car"]]) $(id).onclick = () => {
  world.mode = mode; world.spin = world.lean = 0;
  $("strategy").classList.toggle("riding", mode === "car");
  $("view-circuit").setAttribute("aria-pressed", mode === "circuit"); $("view-car").setAttribute("aria-pressed", mode === "car");
};
new IntersectionObserver(([e]) => (app.inView = e.isIntersecting)).observe($("track"));
$("add-stop").onclick = addStop;
$("best").onclick = findBest;
$("copy-real").onclick = () => { app.plan = copy(app.site.plans[app.driver]); changed(); };
$("from").oninput = (e) => { app.from = +e.target.value; showFrom(); };
$("from").onchange = (e) => takeOver(+e.target.value);
$("play").onclick = () => setPlaying(!app.playing);
function setPlaying(on) {
  app.playing = on;
  $("play").classList.toggle("paused", !on);
  $("play").setAttribute("aria-label", on ? "Pause" : "Play");
}
for (const [id, show] of [["show-real", "real"], ["show-plan", "plan"]]) $(id).onclick = () => {
  app.show = show;
  $("show-real").setAttribute("aria-pressed", show === "real"); $("show-plan").setAttribute("aria-pressed", show === "plan");
  showOnTrack(current(), { [app.driver]: app.plan });
};

// --- The camera ---
const TEAM = { rb: "Racing Bulls", red_bull: "Red Bull", aston_martin: "Aston Martin", mclaren: "McLaren" };
setupCamera({
  site: () => app.site,
  percent,
  teamName: (team) => TEAM[team] || team[0].toUpperCase() + team.slice(1),
  choose(name) {
    app.driver = app.site.race.drivers.findIndex((d) => d.name === name);
    chooseDriver();
    $("strategy").scrollIntoView();
  },
  // The cars the camera has not seen yet are behind the ones it has.
  chances(names, lap) {
    const { race, chances } = app.site, seen = names.map((n) => race.drivers.findIndex((d) => d.name === n));
    const order = [...seen, ...race.drivers.map((_, i) => i).filter((i) => !seen.includes(i))];
    const win = orderChances(live, order.map((i) => chances[0].win[i]), lap, race.total);
    return order.map((i, k) => ({ d: race.drivers[i], win: win[k] })).sort((a, b) => b.win - a.win);
  },
});

// --- Start ---
const live = await (await fetch("data/live.json")).json();
const races = await (await fetch("data/index.json")).json();
setPlaying(app.playing);
const wanted = asked();
setSpace();
await loadRace(races.some((r) => String(r.id) === wanted.race) ? wanted.race : races.at(-1).id, wanted);
setSpace();
document.fonts.ready.then(setSpace);
requestAnimationFrame(frame);
showProof(tip).catch(() => { $("proof").hidden = true; });
