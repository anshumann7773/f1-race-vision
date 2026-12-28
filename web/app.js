import { continueFrom, startFrom } from "./sim.js";
import { Track } from "./track.js";
import { driverOf, keep, load, raceOf, save, seedOf, today } from "./day.js";
import { setupMap, showMap } from "./map.js";
import { showCalls } from "./calls.js";
import { showWhy } from "./why.js";
import { showCircuit } from "./circuits.js";
import { day, drawing, pickDriver, pickRace, place, setupPicker } from "./picker.js";
import { paintOf } from "./teams.js";
import { drawPlaces, drawRiver, drawTrace } from "./charts.js";
import { raceChanged, setupCamera } from "./camera.js";
import { orderChances } from "./live.js";
import { showProof } from "./proof.js";
import { showSeason } from "./season.js";
import { showRewrite } from "./rewrite.js";
import { adviser, showUndercut } from "./undercut.js";
import { canFilm, film } from "./clip.js";
import { endTour, startTour } from "./tour.js";
import { Trick } from "./trick.js";
import { tyreLoss } from "./sim.js";
import { Game, SPEEDS, ordinal, tyreName } from "./game.js";

const $ = (id) => document.getElementById(id);
const COLOUR = ["var(--soft)", "var(--medium)", "var(--hard)", "var(--wet)"];
const NAME = ["Soft", "Medium", "Hard", "Rain"];
const SECONDS_PER_LAP = 6,
  SECONDS_BEHIND = 34; // slower when riding along
const FAST_RUNS = 250,
  FULL_RUNS = 2500;
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

const app = {
  site: null,
  driver: 0,
  from: 0,
  plan: null,
  grid: 0,
  events: [],
  game: null,
  speed: "1",
  show: "plan",
  clock: 0,
  playing: !calm,
  record: null,
  seed: 3,
};

// The circuit in 3D, or flat where the browser has no WebGL. It is by far the largest part of the
// page, so everything else can be used before it has arrived.
let world = null,
  track = null;
import("./world.js")
  .then(({ World }) => {
    world = new World($("track"), $("labels"));
  })
  .catch(() => {
    track = new Track($("track"));
    $("views").hidden = true;
  })
  .then(() => {
    $("film-it").hidden = !world || !canFilm();
    if (!app.site) return;
    (world || track).setOutline(app.site.outline);
    if (app.glow) world?.setDriver(app.glow);
    setSpace();
  });

// The menu goes away while reading on and comes back on the way up. It marks the part being read.
{
  const bar = document.querySelector(".top"),
    links = [...bar.querySelectorAll('nav a[href^="#"]')],
    parts = links.map((a) => document.getElementById(a.hash.slice(1)));
  const mark = () => {
    const now = parts.findLastIndex((p) => p.getBoundingClientRect().top < innerHeight / 2);
    links.forEach((a, i) => a.toggleAttribute("aria-current", i === now));
  };
  addEventListener("scroll", mark, { passive: true });
  mark();
  let last = scrollY;
  addEventListener(
    "scroll",
    () => {
      const y = scrollY;
      if (Math.abs(y - last) < 6) return;
      bar.classList.toggle("gone", y > last && y > 80);
      bar.classList.toggle("over", y > 80);
      last = y;
    },
    { passive: true },
  );
  bar.addEventListener("focusin", () => bar.classList.remove("gone"));
}

// Tabs keep the width of what they hide, because the charts are drawn to fit.
for (const box of document.querySelectorAll("[data-tabs]")) {
  const pages = [...document.querySelectorAll(box.dataset.tabs === "race" ? "#why, #calls" : ".outcome .unfold")],
    buttons = [...box.children];
  const show = (k) => {
    pages.forEach((p, i) => p.classList.toggle("away", i !== k));
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", i === k));
  };
  // A page without data for this race takes its button away.
  const check = () => {
    buttons.forEach((b, i) => (b.hidden = pages[i].hidden));
    const open = buttons.findIndex((b) => b.getAttribute("aria-pressed") === "true");
    if (pages[open].hidden) {
      const k = pages.findIndex((p) => !p.hidden);
      if (k >= 0) show(k);
    }
  };
  buttons.forEach((b, k) => b.addEventListener("click", () => show(k)));
  show(0);
  check();
  for (const p of pages) new MutationObserver(check).observe(p, { attributes: true, attributeFilter: ["hidden"] });
}
for (const b of document.querySelectorAll("[data-more]"))
  b.addEventListener("click", () => {
    $(b.dataset.more).classList.remove("folded");
    b.remove();
  });

const trick = (window.trick = new Trick());

// The car at the top of the page. Without WebGL 2 its words stay, and the page starts with a picture.
let inside = null;
const facts = () =>
  app.site && {
    place: app.site.place,
    lost: (tyre, age) => {
      const curve = app.site.race.tyres[tyre.toUpperCase()];
      return (app.site.race.base / 100) * (tyreLoss(curve, age) - tyreLoss(curve, 0));
    },
  };
document.fonts
  .load("800 40px Mona")
  .catch(() => {})
  .then(() => import("./inside.js"))
  .then(({ Inside }) => {
    inside = new Inside($("inside"), facts());
    window.insideCar = inside;
  })
  .catch((e) => {
    console.warn(e);
    $("inside").classList.add("flat");
    $("start").querySelector("p").textContent =
      "Take real races, change the pit stops, and see what would have happened. The 3D car needs a browser with WebGL.";
  });

import("./tunnel.js")
  .then(async (m) => {
    await document.fonts.ready;
    window.tunnel = m.setupTunnel();
  })
  .catch((e) => {
    console.warn(e);
    $("tunnel").hidden = true;
  });

// --- The simulations run in the background. Only the newest answer of each kind counts. ---
const worker = new Worker("worker.js", { type: "module" });
const second = new Worker("worker.js", { type: "module" }); // for the slow search, so that dragging never waits for it
const waiting = new Map(),
  newest = {};
let counter = 0;
worker.onmessage = second.onmessage = ({ data }) => {
  waiting.get(data.id)?.(data.result);
  waiting.delete(data.id);
};
function work(slot, message) {
  const id = ++counter;
  newest[slot] = id;
  (slot === "best" ? second : worker).postMessage({ id, ...message });
  return new Promise((done) => waiting.set(id, (result) => newest[slot] === id && done(result)));
}

// --- Loading a race ---
async function loadRace(id, wanted) {
  endTour();
  if (app.game || app.waiting) leaveGame();
  const answer = await fetch(`data/${id}.json`);
  if (!answer.ok) {
    $("verdict").textContent = "This race could not be loaded. Reload the page to try again.";
    return;
  }
  const code = wanted?.driver || app.site?.race.drivers[app.driver].code;
  const site = await answer.json();
  app.site = site;
  app.record = null; // the cars of the last race don't belong to this one
  const { drivers } = site.race;
  const teams = {};
  for (const d of drivers) d.second = (teams[d.team] = (teams[d.team] || 0) + 1) === 2;
  const same = drivers.findIndex((d) => d.code === code);
  app.driver = same >= 0 ? same : drivers.findIndex((d) => d.finish === 1);
  $("race-button").innerHTML = `${drawing(
    site.outline.filter((_, i) => i % 3 === 0),
    58,
    44,
  )}<span><b>${site.race.name.replace("Grand Prix", "GP")}</b><span>${day(site.date)}</span></span>`;
  $("ticks").innerHTML = Array.from({ length: Math.floor((site.race.total - 3) / 5) }, (_, k) => 5 * (k + 1))
    .map(
      (lap) => `<span${lap % 10 ? ' class="half"' : ""} style="left:${(100 * lap) / site.race.total}%">${lap}</span>`,
    )
    .join("");
  (world || track)?.setOutline(site.outline);
  buildTower();
  drawRiver($("river"), site, { onPick: takeOver, moment: $("moment") });
  const winner = drivers.find((d) => d.finish === 1);
  $("river-title").textContent = `How ${winner.last} won in ${site.place}`;
  chooseDriver(wanted);
  showSeason(site, openRace, inSimulator()).catch(() => {
    $("title").hidden = true;
  });
  drawCircuit();
  drawUndercut();
  raceChanged();
  inside?.know(facts());
  trick.know(site);
}

const inSimulator = () => new Set(races.map((r) => r.id));

async function openRace(id) {
  $("strategy").scrollIntoView();
  if (id !== app.site.race.id) await loadRace(id);
}

function chooseDriver(wanted) {
  const d = app.site.race.drivers[app.driver],
    paint = paintOf(d.team, Number(String(app.site.race.id).slice(0, 4)));
  for (const [name, value] of [
    ["--glow", paint.glow],
    ["--on", paint.on],
    ["--mark", paint.glow],
  ])
    document.documentElement.style.setProperty(name, value);
  app.glow = paint.glow;
  world?.setDriver(paint.glow);
  $("driver-button").innerHTML =
    `<strong>${d.number}</strong><span><b><span class="first">${d.first} </span>${d.last}</b><span>${d.teamName}</span></span>`;
  const { total } = app.site.race,
    end = app.site.laps.findLastIndex(({ cars }) => cars.some((c) => c[0] === app.driver)) + 1;
  const latest = Math.min(total - 6, end); // a car that has stopped can't be taken over
  $("from").max = latest;
  $("from").disabled = !latest;
  $("from").style.width = `calc(${(100 * latest) / total}% + 18px)`; // so that the handle stands at its lap
  app.from = Math.min(wanted?.from || 0, latest);
  app.grid = Math.min(wanted?.grid || 0, app.site.race.drivers.length) || d.grid;
  app.events = (wanted?.events || app.events).filter((e) => e.lap < app.site.race.total - 1);
  $("from").value = app.from;
  app.plan = copy(app.site.plans[app.driver]) || dryPlan();
  if (wanted?.plan) app.plan = wanted.plan;
  drawStrip($("real-strip"), app.site.plans[app.driver] || rainPlan(), false);
  $("copy-real").disabled = !app.site.plans[app.driver];
  drawWhy();
  changed();
}

// The parts of the page that explain the race to the chosen driver.
const drawWhy = () => {
  const tools = {
    tip,
    pick: (i) => {
      app.driver = i;
      chooseDriver();
    },
  };
  showWhy(app.site, app.driver, tools).catch(() => {
    $("why").hidden = true;
  });
  showCalls(app.site, app.driver, tools).catch(() => {
    $("calls").hidden = true;
  });
  showRewrite(app.site, app.driver).catch(() => {
    $("rewrite").hidden = true;
  });
};

const drawCircuit = () =>
  showCircuit(app.site, { tip, open: openRace }).catch(() => {
    $("circuit").hidden = true;
  });

const drawUndercut = () =>
  showUndercut(app.site, { tip, open: openRace, races: inSimulator() }).catch(() => {
    $("undercut").hidden = true;
  });

const copy = (x) => (x ? JSON.parse(JSON.stringify(x)) : null);

// For drivers whose real strategy can't be simulated, because of rain or an early end.
const dryPlan = () => ({ start: 1, stops: [{ lap: Math.round(app.site.race.total * 0.42), tyre: 2 }] });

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
  const total = app.site.race.total,
    edges = [0, ...plan.stops.map((s) => s.lap), total];
  const tyres = [plan.start, ...plan.stops.map((s) => s.tyre)];
  box.replaceChildren();
  tyres.forEach((tyre, k) => {
    const stint = document.createElement("button");
    const past = editable && app.from > 0 && edges[k] < app.from;
    stint.type = "button";
    stint.className =
      "stint" + (k === tyres.length - 1 ? " last" : "") + (editable && edges[k + 1] <= app.from ? " past" : "");
    stint.disabled = !editable || past;
    stint.style.cssText = `left:${(edges[k] / total) * 100}%;width:${((edges[k + 1] - edges[k]) / total) * 100}%;--t:${COLOUR[tyre]}`;
    const laps = edges[k + 1] - edges[k];
    stint.innerHTML = `<span>${NAME[tyre]}<i>${laps} laps</i></span>`;
    stint.setAttribute(
      "aria-label",
      `${NAME[tyre]} tyres for ${laps} laps${stint.disabled ? "" : ". Press to change the tyre"}`,
    );
    if (!editable) stint.tabIndex = -1;
    stint.onclick = () => {
      const next = (tyre + 1) % 3;
      if (k === 0) app.plan.start = next;
      else app.plan.stops[k - 1].tyre = next;
      changed();
      $("strip").querySelectorAll(".stint")[k]?.focus();
    };
    box.append(stint);
  });
  if (editable) plan.stops.forEach((stop, k) => box.append(stopHandle(box, stop, k)));
}

function stopHandle(box, stop, k) {
  const handle = document.createElement("button"),
    total = app.site.race.total;
  handle.type = "button";
  handle.className = "stop";
  handle.disabled = stop.lap <= app.from;
  handle.style.left = `${(stop.lap / total) * 100}%`;
  handle.innerHTML = `<b>Lap ${stop.lap}</b>`;
  handle.setAttribute("aria-label", `Pit stop after lap ${stop.lap}. Arrow keys move it, Delete removes it`);
  const move = (lap, final) => {
    const stops = app.plan.stops,
      low = Math.max(app.from, stops[k - 1]?.lap ?? 0) + 1,
      high = (stops[k + 1]?.lap ?? total) - 1;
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
      removeEventListener("pointermove", drag);
      removeEventListener("pointerup", drop);
      removeEventListener("pointercancel", drop);
      if (e.clientY < rect.top - 90 || e.clientY > rect.bottom + 90) {
        app.plan.stops.splice(k, 1);
        changed();
      } else move(app.plan.stops[k].lap, true);
    };
    addEventListener("pointermove", drag);
    addEventListener("pointerup", drop);
    addEventListener("pointercancel", drop);
  };
  handle.ondblclick = () => {
    app.plan.stops.splice(k, 1);
    changed();
  };
  handle.onkeydown = (e) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, PageDown: -5, PageUp: 5 }[e.key];
    if (step) {
      e.preventDefault();
      move(stop.lap + step, true);
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      app.plan.stops.splice(k, 1);
      changed();
    }
    $("strip").querySelectorAll(".stop")[k]?.focus();
  };
  return handle;
}

function addStop() {
  const total = app.site.race.total,
    edges = [app.from, ...app.plan.stops.map((s) => s.lap).filter((l) => l > app.from), total];
  let widest = 0;
  for (let i = 1; i < edges.length - 1; i++)
    if (edges[i + 1] - edges[i] > edges[widest + 1] - edges[widest]) widest = i;
  const lap = Math.round((edges[widest] + edges[widest + 1]) / 2);
  app.plan.stops.push({ lap, tyre: 2 });
  app.plan.stops.sort((a, b) => a.lap - b.lap);
  changed();
}

// --- Safety cars: a press on the empty lane sends one out, a press on it makes it a virtual one ---
const longest = (kind) => Math.max(2, Math.round(app.site.race.neutral[kind.toLowerCase()].laps));
const fits = (lap, kind, but) =>
  lap >= app.from + 2 &&
  lap <= app.site.race.total - 2 &&
  app.events.every((e) => e === but || lap + longest(kind) <= e.lap || e.lap + longest(e.kind) <= lap);

function drawEvents() {
  const box = $("events"),
    total = app.site.race.total;
  box.replaceChildren();
  if (!app.events.length) box.innerHTML = `<span>Press here to send it out</span>`;
  for (const event of app.events) {
    const name = event.kind === "SC" ? "Safety car" : "Virtual safety car",
      block = document.createElement("div"),
      body = document.createElement("button"),
      off = document.createElement("button");
    block.className = "event" + (event.lap <= app.from ? " past" : "");
    block.style.cssText = `left:${((event.lap - 1) / total) * 100}%;width:${(longest(event.kind) / total) * 100}%`;
    body.type = off.type = "button";
    off.className = "off";
    off.textContent = "×";
    body.innerHTML = `<b>${event.kind}</b>`;
    body.title = `${name} on lap ${event.lap}`;
    body.setAttribute(
      "aria-label",
      `${name} on lap ${event.lap}. Arrow keys move it, Enter changes the kind, Delete removes it`,
    );
    off.setAttribute("aria-label", `Remove the ${name.toLowerCase()} on lap ${event.lap}`);
    const remove = () => {
      app.events = app.events.filter((e) => e !== event);
      changed();
    };
    const move = (lap, final) => {
      if (fits(lap, event.kind, event) && lap !== event.lap) {
        event.lap = lap;
        changed(!final);
      } else if (final) changed();
    };
    const swap = () => {
      event.kind = event.kind === "SC" ? "VSC" : "SC";
      if (!fits(event.lap, event.kind, event)) event.kind = "VSC";
      changed();
    };
    off.onpointerdown = (e) => e.stopPropagation();
    off.onclick = (e) => {
      e.stopPropagation();
      remove();
    };
    body.onpointerdown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const rect = box.getBoundingClientRect(),
        hold = e.clientX,
        first = event.lap;
      let moved = false;
      const drag = (e) => {
        if (Math.abs(e.clientX - hold) > 4) moved = true;
        if (moved) move(first + Math.round(((e.clientX - hold) / rect.width) * total), false);
      };
      const drop = () => {
        removeEventListener("pointermove", drag);
        removeEventListener("pointerup", drop);
        removeEventListener("pointercancel", drop);
        if (moved) changed();
        else swap();
      };
      addEventListener("pointermove", drag);
      addEventListener("pointerup", drop);
      addEventListener("pointercancel", drop);
    };
    body.onkeydown = (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key],
        k = app.events.indexOf(event);
      if (step) {
        e.preventDefault();
        move(event.lap + step, true);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        return remove();
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        swap();
      } else return;
      box.querySelectorAll(".event > button:first-child")[k]?.focus();
    };
    block.append(body, off);
    box.append(block);
  }
}

function sendOut(e) {
  const rect = $("events").getBoundingClientRect(),
    lap = Math.round(((e.clientX - rect.left) / rect.width) * app.site.race.total) + 1;
  if (app.events.length >= 4 || !fits(lap, "SC")) return;
  app.events.push({ lap, kind: "SC" });
  app.events.sort((a, b) => a.lap - b.lap);
  changed();
}

// --- The starting place ---
function moveGrid(by) {
  app.grid = Math.max(1, Math.min(app.site.race.drivers.length, app.grid + by));
  changed();
}

function drawGrid() {
  const real = app.site.race.drivers[app.driver].grid,
    n = app.site.race.drivers.length;
  $("grid-place").textContent = app.grid;
  $("grid-note").textContent = app.from
    ? "The race is under way"
    : app.grid === real
      ? "As it really was"
      : `In reality ${place(real)}`;
  $("grid-up").disabled = app.from > 0 || app.grid <= 1;
  $("grid-down").disabled = app.from > 0 || app.grid >= n;
}

// --- Simulating and showing the outcome ---
function current() {
  const race = app.from
    ? continueFrom(app.site.race, app.site.laps, app.from)
    : startFrom(app.site.race, app.driver, app.grid);
  return { ...race, events: app.events.filter((e) => e.lap > app.from).map((e) => ({ ...e })) };
}
const legal = (plan) => new Set([plan.start, ...plan.stops.map((s) => s.tyre)]).size > 1;

const pastStops = () => (app.from ? app.plan.stops.filter((s) => s.lap <= app.from) : []);

// A result only counts while the page still shows the race, the driver and the lap it was made for.
const here = () => [app.site.race.id, app.driver, app.from].join(),
  fresh = () => app.shown && app.shownFor === here();

async function changed(dragging = false) {
  drawStrip($("strip"), app.plan, true);
  drawEvents();
  drawGrid();
  showFrom();
  $("add-stop").disabled = app.plan.stops.length >= 4;
  const race = current(),
    plans = { [app.driver]: app.plan },
    real = app.site.plans[app.driver],
    asked = here();
  if (!dragging) {
    showOnTrack(race, plans);
    remember();
    showPlans();
    showMap(race, app.driver, app.plan, pastStops());
  }
  for (const runs of dragging ? [FAST_RUNS] : [FAST_RUNS, FULL_RUNS]) {
    const mine = await work("mine", {
      kind: "simulate",
      race,
      options: { runs, plans, seed: app.seed, follow: app.driver },
    });
    const theirs =
      real &&
      (await work("theirs", {
        kind: "simulate",
        race,
        options: { runs, plans: { [app.driver]: real }, seed: app.seed, follow: app.driver },
      }));
    if (asked !== here()) return;
    outcome(mine, theirs, runs);
  }
}

function showFrom() {
  $("from-text").textContent = app.from ? `after lap ${app.from}` : "before the start";
  $("from-text").style.left = `${(100 * app.from) / app.site.race.total}%`;
  $("from-text").style.transform = `translateX(-${Math.min(100, (160 * app.from) / app.site.race.total)}%)`;
}

const percent = (x) => (x > 0 && x < 0.01 ? "under 1%" : `${Math.round(x * 100)}%`);

// What is worth hoping for with this car: a win, the podium or points. It stays the same while the
// strategy or the safety cars change, so that the numbers can be compared.
const GOAL = { win: "wins", podium: "finishes on the podium", points: "scores points" };
function aim(all, realAll) {
  const key = [app.site.race.id, app.driver, app.from, app.grid].join(),
    best = (part) => Math.max(all[app.driver][part], realAll?.[app.driver][part] || 0);
  if (app.goal?.key !== key)
    app.goal = { key, goal: best("win") > 0.02 ? "win" : best("podium") > 0.03 ? "podium" : "points" };
  return { goal: app.goal.goal, words: GOAL[app.goal.goal] };
}

function outcome(all, realAll, runs) {
  app.shown = [all, realAll, runs];
  app.shownFor = here();
  const d = app.site.race.drivers[app.driver],
    mine = all[app.driver],
    real = realAll?.[app.driver];
  const { goal, words } = aim(all, realAll);
  const same = JSON.stringify(app.plan) === JSON.stringify(app.site.plans[app.driver]),
    notes = [];
  if (!legal(app.plan)) notes.push("The rules ask for two kinds of dry tyres. This strategy uses only one.");
  if (app.site.wet > 0.05) notes.push("It rained in this race. The simulation is always dry.");
  if (!notes.length)
    notes.push(d.retired ? `In reality ${d.last} retired.` : `In reality ${d.last} finished ${place(d.finish)}.`);
  const then = real && !same ? ` With the real strategy it is <b>${percent(real[goal])}</b>.` : "";
  $("verdict").innerHTML =
    `<strong class="figure">${percent(mine[goal]).replace("under ", "<")}</strong><span>is the chance that ${d.last} ${words}${same ? " with the real strategy" : ""}.${then}</span><small>${notes.join(" ")}</small>`;
  drawUnfold(mine, real, d);
  $("places-title").textContent = `Where ${d.last} finishes`;
  drawPlaces($("places"), mine, real, tip);
  $("places-legend").innerHTML =
    `<span style="--k:var(--mark)">Your strategy</span>` +
    (real ? `<span class="tick" style="--k:var(--ink)">The real strategy</span>` : "") +
    `${runs.toLocaleString("en")} simulated races each. The last places are mostly cars that retired.`;
}

// The usual place after every lap. What has really happened before the start of the simulation comes first.
function drawUnfold(mine, real, d) {
  const past = [{ mean: app.from ? d.grid : app.grid }];
  for (const { cars } of app.site.laps.slice(0, app.from)) {
    const k = cars.findIndex((c) => c[0] === app.driver);
    past.push(k < 0 ? null : { mean: k + 1 });
  }
  const whole = (r) =>
    r && [...past, ...r.trace.slice(app.from + 1)].map((p) => p && { low: p.mean, high: p.mean, ...p });
  const a = whole(mine),
    b = JSON.stringify(app.plan) === JSON.stringify(app.site.plans[app.driver]) ? null : whole(real);
  drawTrace(
    $("trace"),
    {
      mine: a,
      real: b,
      from: app.from,
      race: app.site.race,
      stops: app.plan.stops,
      events: app.events.map((e) => ({ ...e, laps: longest(e.kind) })),
      tyre: COLOUR,
    },
    tip,
  );
  $("trace-text").textContent = inWords(a, b, d);
  $("trace-legend").innerHTML =
    `<span style="--k:var(--mark)">Your strategy, with the middle half of the races</span>` +
    (b ? `<span class="tick" style="--k:var(--ink)">The real strategy</span>` : "");
}

function inWords(a, b, d) {
  const end = a.findLast((p) => p),
    places = (x) => `${x.toFixed(1)} ${x.toFixed(1) === "1.0" ? "place" : "places"}`;
  if (!end) return "";
  if (!b)
    return `${d.last}’s average place after every lap, while still in the race. Change the strategy to compare it with the real one.`;
  const gain = b.map((p, k) => (p && a[k] ? p.mean - a[k].mean : 0)),
    last = gain.at(-1),
    best = gain.indexOf(Math.max(...gain)),
    worst = gain.indexOf(Math.min(...gain));
  if (Math.abs(last) < 0.15)
    return `At the flag it makes no real difference. The largest gap on the way is ${places(Math.max(gain[best], -gain[worst]))}, after lap ${gain[best] > -gain[worst] ? best : worst}.`;
  let turn = gain.length - 1;
  while (turn > 0 && Math.sign(gain[turn - 1]) === Math.sign(last)) turn--;
  return `Your strategy ends ${places(Math.abs(last))} ${last > 0 ? "ahead of" : "behind"} the real one. ${turn > app.from + 1 ? `It is ${last > 0 ? "ahead" : "behind"} for good from lap ${turn} on.` : `It is ${last > 0 ? "ahead" : "behind"} all the way.`}`;
}

// --- The best strategies, searched for in the background ---
function search() {
  const key = `${app.site.race.id} ${app.driver} ${app.from} ${app.grid} ${JSON.stringify(app.events)}`,
    driver = app.driver,
    from = app.from;
  if (app.search?.key === key) return app.search.found;
  const past = pastStops(),
    start = app.plan.start,
    race = current(),
    real = app.site.plans[driver];
  // The real strategy takes part as well. The final uses the same races as the big number, so that the two agree.
  const also = real
    ? [{ start: from ? race.drivers[driver].tyre : real.start, stops: real.stops.filter((s) => s.lap > from) }]
    : [];
  const found = work("best", {
    kind: "best",
    race,
    driver,
    options: { runs: 300, seed: app.seed, final: 5, finalRuns: FULL_RUNS, also },
  }).then((best) =>
    best.map((b) => ({ ...b, plan: { start: from ? start : b.plan.start, stops: [...past, ...b.plan.stops] } })),
  );
  app.search = { key, found };
  $("plans").innerHTML = `<p class="empty">Racing about a dozen strategies against each other…</p>`;
  return found;
}

async function showPlans() {
  const found = search(),
    best = await found;
  if (app.search.found !== found) return;
  const box = $("plans"),
    now = JSON.stringify(app.plan);
  box.innerHTML = `<div class="plan plan-head"><span>Press one to use it</span><span>Points</span><span>Wins</span></div>`;
  for (const b of best.slice(0, 7)) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "plan";
    row.setAttribute("aria-pressed", JSON.stringify(b.plan) === now);
    const strip = document.createElement("div");
    strip.className = "strip small";
    drawStrip(strip, b.plan, false);
    strip
      .querySelectorAll("button")
      .forEach((s) =>
        s.replaceWith(Object.assign(document.createElement("i"), { className: s.className, style: s.style.cssText })),
      );
    row.append(strip);
    row.insertAdjacentHTML(
      "beforeend",
      `<b>${b.points.toFixed(1)}</b><span>${percent(b.result.win).replace("under ", "<")}</span>`,
    );
    row.setAttribute("aria-label", `Use ${describe(b.plan)}: ${b.points.toFixed(1)} points on average`);
    row.onclick = () => {
      app.plan = copy(b.plan);
      changed();
    };
    box.append(row);
  }
  const real = JSON.stringify(app.site.plans[app.driver]),
    rank = best.findIndex((b) => JSON.stringify(b.plan) === real);
  const said =
    rank < 0
      ? ""
      : rank
        ? `The real strategy scores ${best[rank].points.toFixed(1)}. `
        : "The first one is the real strategy. ";
  box.insertAdjacentHTML(
    "beforeend",
    `<p class="plans-note">${said}Average points for the finishing place. Differences below about half a point are chance.</p>`,
  );
}

async function findBest() {
  const button = $("best");
  button.disabled = true;
  button.textContent = "Searching…";
  const found = search(),
    best = await found;
  button.disabled = false;
  button.textContent = "Find the best";
  if (app.search.found !== found) return;
  app.plan = copy(best[0].plan);
  return changed();
}

// --- The address of the page always leads back to what is shown ---
const LETTERS = "SMHR";
const written = (plan) => LETTERS[plan.start] + plan.stops.map((s) => s.lap + LETTERS[s.tyre]).join("");
function remember() {
  const q = new URLSearchParams({ race: app.site.race.id, driver: app.site.race.drivers[app.driver].code });
  if (JSON.stringify(app.plan) !== JSON.stringify(app.site.plans[app.driver])) q.set("plan", written(app.plan));
  if (app.from) q.set("from", app.from);
  if (app.grid !== app.site.race.drivers[app.driver].grid) q.set("grid", app.grid);
  if (app.events.length) q.set("sc", app.events.map((e) => e.lap + (e.kind === "VSC" ? "V" : "")).join("."));
  history.replaceState(null, "", `?${q}${location.hash}`);
}
function asked() {
  const q = new URLSearchParams(location.search),
    parts = [...(q.get("plan") || "").matchAll(/(\d*)([SMHR])/g)];
  const plan =
    parts.length && !parts[0][1]
      ? {
          start: LETTERS.indexOf(parts[0][2]),
          stops: parts.slice(1, 5).map((p) => ({ lap: +p[1], tyre: LETTERS.indexOf(p[2]) })),
        }
      : null;
  const rising =
    plan && plan.start < 3 && plan.stops.every((s, i) => s.tyre < 3 && s.lap > (plan.stops[i - 1]?.lap || 0)); // the simulation has no rain tyres
  const seed = parseInt(q.get("live"), 36),
    beat = parseInt(q.get("beat"));
  return {
    day: q.has("day"),
    live: seed >= 0 && seed < 1e9 && beat > 0 && beat < 30 ? { seed, beat } : null,
    race: q.get("race"),
    driver: q.get("driver"),
    from: parseInt(q.get("from")) || 0,
    plan: rising ? plan : null,
    grid: Math.max(0, parseInt(q.get("grid")) || 0),
    events: [...(q.get("sc") || "").matchAll(/(\d+)(V?)/g)]
      .slice(0, 4)
      .map((m) => ({ lap: +m[1], kind: m[2] ? "VSC" : "SC" }))
      .filter((e) => e.lap > 1)
      .sort((a, b) => a.lap - b.lap),
  };
}

const describe = (p) => [NAME[p.start], ...p.stops.map((s) => `${NAME[s.tyre]} from lap ${s.lap}`)].join(", ");

// --- The race on the track ---
function realRecord() {
  return app.site.laps.map(({ state, cars }, i) => ({
    lap: i + 1,
    state,
    cars: cars.map(([i, gap, tyre, age, , , , pit]) => ({ i, gap, tyre, age, pit })),
  }));
}

async function showOnTrack(race, plans) {
  if (app.game || app.waiting) return;
  if (app.show === "real") {
    app.record = realRecord();
    app.base = 0;
    $("play-note").textContent = "From the official timing.";
  } else {
    const asked = here(),
      { record } = await work("show", { kind: "show", race, options: { seed: app.seed * 7919, plans } });
    if (asked !== here() || app.show === "real" || app.game || app.waiting) return;
    app.record = [...realRecord().slice(0, app.from), ...record];
    app.base = app.from;
    $("play-note").textContent = "One of many simulated races.";
  }
  app.grids = (app.show === "real" ? app.site.race : race).drivers.map((d) => d.grid);
  app.clock = app.show === "real" ? 0 : Math.max(0, app.from - 1);
}

function buildTower() {
  $("tower").innerHTML = app.site.race.drivers
    .map(
      (d) =>
        `<li style="--c:${d.colour}"><span class="no"></span><span class="bar"></span><span class="code">${d.code}</span><span class="gap"></span><span class="dot"></span></li>`,
    )
    .join("");
  $("tower").style.setProperty("--count", app.site.race.drivers.length);
}

let before = performance.now(),
  towerLap = -1;
function frame(now) {
  requestAnimationFrame(frame); // first, so that no error can stop the picture for good
  const step = Math.min(0.1, (now - before) / 1000);
  before = now;
  if (app.record?.length) {
    const last = app.record.length;
    if (app.playing)
      app.clock += step / (app.game ? SPEEDS[app.speed] : world?.mode === "car" ? SECONDS_BEHIND : SECONDS_PER_LAP);
    if (app.game) {
      app.clock = Math.min(app.clock, last);
      onPitWall(app.clock);
    } else if (app.clock > last + 1.5) app.clock = app.show === "real" ? 0 : app.base;
    const clock = Math.min(app.clock, last),
      lap = Math.floor(clock),
      part = clock - lap;
    const first = new Map(app.record[0].cars.map((c) => [c.i, c.tyre]));
    const start = app.site.race.drivers
      .map((_, i) => ({ i, gap: app.grids[i] * 0.25, tyre: first.get(i) }))
      .sort((a, b) => a.gap - b.gap);
    const a = lap ? app.record[lap - 1].cars : start,
      b = (app.record[lap] || app.record[last - 1]).cars;
    const base = app.site.race.base,
      cars = [];
    const next = new Map(b.map((c) => [c.i, c]));
    a.forEach((car) => {
      const to = next.get(car.i);
      if (!to) return; // out of the race
      const gap = car.gap + (to.gap - car.gap) * part,
        d = app.site.race.drivers[car.i];
      cars.push({
        progress: clock - gap / base,
        colour: d.colour,
        tyre: to.tyre,
        me: car.i === app.driver,
        label: d.code,
      });
    });
    if (app.inView) {
      if (world) {
        world.draw(cars, step);
        if (app.film && !app.film(now, world.mode === "car" ? wholeView() : world.free, world.shown, clock))
          app.film = null;
      } else
        track?.draw(
          cars
            .map((c, i) => ({ ...c, label: c.me || !i ? c.label : "" }))
            .reverse()
            .sort((x, y) => x.me - y.me),
        );
      $("axis").style.setProperty("--at", `${Math.min(100, (100 * clock) / app.site.race.total)}%`);
    }
    if (lap !== towerLap || app.fresh !== app.record) {
      towerLap = lap;
      app.fresh = app.record;
      updateTower(a, lap);
    }
  }
}

const narrow = matchMedia("(max-width: 1020px)");
function spot(place) {
  // two columns on small screens
  const half = Math.ceil(app.site.race.drivers.length / 2),
    right = narrow.matches && place >= half;
  return `translate(${right ? "calc(100% + 20px)" : "0"}, calc(var(--row) * ${right ? place - half : place}))`;
}

function updateTower(cars, lap) {
  $("tower-lap").textContent = `Lap ${Math.min(lap + 1, app.site.race.total)} of ${app.site.race.total}`;
  const state = lap ? app.record[lap - 1].state : "";
  $("tower-state").textContent = { SC: "Safety car", VSC: "Virtual safety car", RED: "Red flag" }[state] || "";
  const rows = [...$("tower").children],
    seen = new Set();
  cars.forEach((car, place) => {
    seen.add(car.i);
    const row = rows[car.i],
      gap = place && lap ? car.gap : 0;
    row.className = car.i === app.driver ? "me" : "";
    row.style.transform = spot(place);
    row.style.opacity = 1;
    row.children[0].textContent = place + 1;
    row.children[3].textContent =
      place && lap
        ? gap > app.site.race.base
          ? `+${Math.floor(gap / app.site.race.base)} lap`
          : `+${gap.toFixed(1)}`
        : "";
    row.children[4].style.setProperty("--t", COLOUR[car.tyre] || "transparent");
  });
  let place = cars.length;
  rows.forEach((row, i) => {
    if (seen.has(i)) return;
    row.style.transform = spot(place++);
    row.style.opacity = 0.45;
    row.className = i === app.driver ? "me" : "";
    row.children[0].textContent = "";
    row.children[3].textContent = "out";
  });
}

// --- The live race (web/game.js) ---
const HEADLINE = document.querySelector(".intro h2").innerHTML;
function goLive(challenge = null) {
  endTour();
  const d = app.site.race.drivers[app.driver],
    race = { ...startFrom(app.site.race, app.driver, app.grid), events: [] };
  race.drivers = race.drivers.map((x, i) => (i === app.driver ? { ...x, retire: 0 } : x)); // your own car always holds
  if (world && world.mode !== "circuit") $("view-circuit").click();
  $("strategy").classList.add("live");
  $("strategy").classList.remove("over");
  document.querySelector(".intro h2").innerHTML = "Your race, your&nbsp;call.";
  document.querySelector(".deck:not(.game)").hidden = true;
  $("game").hidden = false;
  app.game = null;
  app.waiting = {
    race,
    challenge,
    usual: work("usual", { kind: "simulate", race, options: { runs: 1500, seed: 11 } }),
  };
  app.record = realRecord()
    .slice(0, 1)
    .map((r) => ({
      ...r,
      cars: race.drivers.map((x, i) => ({ i, gap: x.grid * 0.25, tyre: -1, age: 0 })).sort((a, b) => a.gap - b.gap),
    }));
  app.grids = race.drivers.map((x) => x.grid);
  app.clock = 0;
  setPlaying(false);
  $("game-place").innerHTML =
    `<strong class="figure">P${app.grid}</strong><span>${d.last} starts ${ordinal(app.grid)}. You call the pit stops.</span>${challenge ? `<small>${challenge.day ? "Today everybody gets this race, with the same luck." : "The same race as your friend’s, with the same luck."}</small>` : ""}`;
  $("radio").textContent = challenge?.day
    ? `The race of the day: ${d.last} in ${app.site.place}. Your first try counts. Choose the tyre for the start.`
    : challenge
      ? `Your friend finished ${ordinal(challenge.beat)} in this race. Choose a tyre and do better.`
      : "Choose the tyre for the start. Then watch the gaps, listen to the radio and stop at the right moment.";
  $("box-title").textContent = "Start on";
  $("box-note").textContent = "Pressing one starts the race.";
  $("game-facts").innerHTML = "";
  $("game-strip").replaceChildren();
  $("game-play").hidden = $("speeds").hidden = true;
  tyreButtons(true);
  setSpace();
  $("strategy").scrollIntoView();
}

function leaveGame() {
  app.game = app.waiting = null;
  $("strategy").classList.remove("live", "over");
  document.querySelector(".intro h2").innerHTML = HEADLINE;
  document.querySelector(".deck:not(.game)").hidden = false;
  $("game").hidden = true;
  setPlaying(true);
  setSpace();
  showOnTrack(current(), { [app.driver]: app.plan });
}

const tyreButtons = (on) => document.querySelectorAll(".box-now button").forEach((b) => (b.disabled = !on));

function pressTyre(tyre) {
  if (app.waiting && !app.game) {
    // lights out
    app.game = new Game(
      app.waiting.race,
      app.driver,
      tyre,
      app.waiting.challenge?.seed ?? Math.floor(Math.random() * 1e9),
    );
    {
      const { game } = app;
      adviser().then(
        (chance) => {
          game.undercut = chance;
        },
        () => {},
      );
    }
    app.record = app.game.record;
    app.clock = 0;
    towerLap = -1;
    app.gameLap = -1;
    app.over = false;
    $("box-title").textContent = "Stop for";
    $("box-note").textContent = "";
    $("game-play").hidden = $("speeds").hidden = false;
    $("radio").textContent = "Lights out, and away we go.";
    return setPlaying(true);
  }
  const lap = app.game?.stop(app.clock, tyre);
  if (!lap) return ($("radio").textContent = "Not possible now.");
  app.record = app.game.record;
  $("radio").textContent = `Box, box. ${tyreName(tyre)} tyres at the end of lap ${lap}.`;
}

// Called with every picture. The numbers change once a lap.
function onPitWall(clock) {
  const { game } = app,
    lap = Math.floor(clock),
    { total } = app.site.race;
  if (lap !== app.gameLap) {
    app.gameLap = lap;
    const message = lap && game.message(lap),
      f = game.facts(lap);
    if (message) $("radio").textContent = message;
    if (f && !f.out) {
      const next = game.plan.stops.at(-1);
      $("game-facts").innerHTML = [
        [f.front ? `${f.front.gap.toFixed(1)} s` : "Leading", f.front ? `behind ${f.front.d.last}` : ""],
        [f.back ? `${f.back.gap.toFixed(1)} s` : "", f.back ? `ahead of ${f.back.d.last}` : ""],
        [
          `${Math.round(f.me.age)} ${Math.round(f.me.age) === 1 ? "lap" : "laps"}`,
          `old, costing ${f.wear.toFixed(1)} s a lap`,
        ],
      ]
        .map(([a, b]) => `<li><b>${a}</b> ${b}</li>`)
        .join("");
      $("box-note").textContent =
        next?.lap > lap
          ? `${tyreName(next.tyre)} is ready for you.`
          : `Costs ${f.loss.toFixed(0)} s. You would come out around ${ordinal(f.after)}.`;
      $("game-place").querySelector(".figure").textContent = `P${f.place}`;
      if (lap < total)
        work("live", { kind: "simulate", race: game.state(lap), options: { runs: 400, seed: 5 } }).then((all) => {
          if (app.game !== game || app.over) return;
          const me = all[app.driver];
          $("game-place").querySelector("span").innerHTML =
            me.podium > 0.02
              ? `From here, <b>${percent(me.win)}</b> to win and <b>${percent(me.podium)}</b> for the podium.`
              : `From here, <b>${percent(me.points)}</b> to score points.`;
        });
    }
    tyreButtons(!f?.out && lap < total - 1);
    if ((lap >= total || f?.out) && !app.over) endGame();
  }
  const edges = [0, ...game.plan.stops.map((s) => s.lap), 1e9],
    tyres = [game.plan.start, ...game.plan.stops.map((s) => s.tyre)];
  const box = $("game-strip");
  while (box.children.length > tyres.length) box.lastChild.remove();
  tyres.forEach((t, k) => {
    const part =
        box.children[k] ||
        box.appendChild(Object.assign(document.createElement("i"), { className: "stint", innerHTML: "<span></span>" })),
      to = Math.min(edges[k + 1], clock);
    part.style.cssText = `left:${(edges[k] / total) * 100}%;width:${(Math.max(0, to - edges[k]) / total) * 100}%;--t:${COLOUR[t]}`;
    part.firstChild.textContent = NAME[t];
  });
}

async function endGame() {
  const { game } = app,
    d = app.site.race.drivers[app.driver],
    beat = app.waiting.challenge?.beat;
  app.over = true;
  const r = game.result((await app.waiting.usual)[app.driver]);
  if (app.game !== game) return;
  const started = app.waiting.race.drivers[app.driver].grid,
    place = r.place ? ordinal(r.place) : "";
  $("game-place").innerHTML = r.place
    ? `<strong class="figure">P${r.place}</strong><span>${r.better === null ? "" : `You beat <b>${Math.round(100 * r.better)}%</b> of the computer’s races in the same car.`}</span><small>${started === d.grid ? `The real ${d.last} ${d.retired ? "retired" : `finished ${ordinal(d.finish)}`}.` : `You started ${ordinal(started)}.`}</small>`
    : `<strong class="figure">Out</strong><span>${r.unfair ? "Disqualified: you used only one kind of tyre." : "The car broke down. That is racing."}</span>`;
  $("radio").textContent = !r.place
    ? "Try it again?"
    : r.place === 1
      ? `You win the ${app.site.race.name}!`
      : r.place <= 3
        ? `The podium! ${place} place for ${d.last}.`
        : r.place <= 10
          ? `${place} place, in the points.`
          : `${place} place. No points today.`;
  if (beat && r.place)
    $("radio").textContent =
      r.place < beat
        ? `${place}! You beat your friend, who finished ${ordinal(beat)}.`
        : r.place === beat
          ? `${place}, exactly like your friend.`
          : `${place}. Your friend still leads with ${ordinal(beat)}.`;
  const date = app.waiting.challenge?.day,
    had = load(),
    first = date && had?.date !== date;
  if (first) {
    save(keep(had, date, r.place, r.better));
    drawDay();
  }
  const kept = date && load();
  if (date)
    $("radio").textContent +=
      first && kept?.row > 1
        ? ` That is day ${kept.row} in a row.`
        : had?.date === date
          ? ` Your first try counts: ${had.place ? ordinal(had.place) : "out"}.`
          : " A new race waits tomorrow.";
  $("strategy").classList.add("over");
  setPlaying(false);
  $("game-facts").innerHTML = "";
  $("game-play").hidden = $("speeds").hidden = true;
  const box = $("box-note");
  $("box-title").textContent = "";
  const button = (textContent, press) =>
    Object.assign(document.createElement("button"), {
      type: "button",
      className: "again",
      textContent,
      onclick: (e) => press(e.target),
    });
  box.replaceChildren(
    button("Race again", () => {
      box.replaceChildren();
      goLive();
    }),
    button("Study this strategy", () => {
      box.replaceChildren();
      app.plan = copy(game.plan);
      leaveGame();
      changed();
    }),
    ...(date && kept
      ? [
          button("Share your result", async (b) => {
            const score = kept.place
              ? `${ordinal(kept.place)} with ${d.last} in ${app.site.place}${kept.better === null ? "" : `, better than ${Math.round(100 * kept.better)}% of the computer’s races`}`
              : `out with ${d.last} in ${app.site.place}`;
            try {
              await navigator.clipboard.writeText(
                `Undercut, race of the day, ${day(date)}: ${score}.${kept.row > 1 ? ` ${kept.row} days in a row.` : ""} Same race, same luck for everybody: ${location.origin}${location.pathname}?day`,
              );
              b.textContent = "Copied. Paste it anywhere";
            } catch {
              b.textContent = "Copying is not allowed here";
            }
          }),
        ]
      : []),
    ...(r.place && !date
      ? [
          button("Challenge a friend", async (b) => {
            const q = new URLSearchParams({
              race: app.site.race.id,
              driver: d.code,
              grid: started,
              live: game.seed.toString(36),
              beat: r.place,
            });
            const link = `${location.origin}${location.pathname}?${q}`;
            try {
              await navigator.clipboard.writeText(
                `I finished ${ordinal(r.place)} with ${d.last} in the ${app.site.race.name}. Same race, same luck: can you do better? ${link}`,
              );
              b.textContent = "Copied. Paste it to a friend";
            } catch {
              b.textContent = "Copying is not allowed here";
            }
          }),
        ]
      : []),
  );
}

// --- A video of what is on the circuit now ---
function wholeView() {
  const { free, wide, tall } = world;
  return { x: Math.max(0, free.x - 40), y: 0, w: Math.min(wide, free.w + 80), h: tall * 0.9 };
}
function question(d) {
  const real = app.site.plans[app.driver],
    same = JSON.stringify(app.plan) === JSON.stringify(real),
    next = app.plan.stops.filter((s) => s.lap > app.from);
  if (app.show === "real")
    return `${app.site.race.name.replace("Grand Prix", "GP")} ${String(app.site.race.id).slice(0, 4)}`;
  if (!app.from && app.grid !== d.grid) return `What if ${d.last} starts ${place(app.grid)}?`;
  if (app.events.length) return `What if the safety car comes on lap ${app.events[0].lap}?`;
  if (!same && next.length === 1) return `What if ${d.last} stops on lap ${next[0].lap}?`;
  if (!same && next.length)
    return `What if ${d.last} stops ${["", "once", "twice", "three times", "four times"][app.plan.stops.length]}?`;
  return `${d.last} in ${app.site.place}`;
}

function filmIt() {
  if (app.film || !fresh()) return;
  const d = app.site.race.drivers[app.driver],
    paint = paintOf(d.team, Number(String(app.site.race.id).slice(0, 4))),
    [all, realAll] = app.shown,
    button = $("film-it"),
    { total } = app.site.race;
  const { goal, words } = aim(all, realAll),
    edges = [0, ...app.plan.stops.map((s) => s.lap), total],
    colours = ["#e8404a", "#f0c02c", "#e4e7ea", "#2fa866"];
  const real = realAll && JSON.stringify(app.plan) !== JSON.stringify(app.site.plans[app.driver]);
  setPlaying(true);
  button.disabled = true;
  button.textContent = "Filming…";
  $("strategy").scrollIntoView();
  app.film = film(
    $("track"),
    {
      accent: paint.glow,
      on: paint.on,
      title: question(d),
      total,
      chance: percent(all[app.driver][goal]).replace("under ", "<"),
      words: `chance that ${d.last} ${words}`,
      compare: real
        ? `${percent(realAll[app.driver][goal])} with the real strategy`
        : `${app.site.race.name} ${String(app.site.race.id).slice(0, 4)}`,
      stints: [app.plan.start, ...app.plan.stops.map((s) => s.tyre)].map((t, i) => ({
        from: edges[i],
        to: edges[i + 1],
        colour: colours[t],
        name: NAME[t],
      })),
      events: app.events.map((e) => ({ lap: e.lap, laps: longest(e.kind) })),
      address: (location.host + location.pathname).replace(/\/$/, ""),
    },
    (blob, ending) => {
      const link = Object.assign(document.createElement("a"), {
        href: URL.createObjectURL(blob),
        download: `undercut-${app.site.race.id}-${d.code}.${ending}`,
      });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 20000);
      button.disabled = false;
      button.textContent = "Saved";
      setTimeout(() => (button.textContent = "Save a video"), 2500);
    },
  );
}

// The circuit goes into the space that the words and the order leave free.
function setSpace() {
  const stage = $("strategy").getBoundingClientRect(),
    rect = (s) => document.querySelector(s).getBoundingClientRect(),
    deck = rect(".deck:not([hidden])"),
    intro = rect(".intro"),
    high = deck.top - stage.top;
  if (narrow.matches) $("strategy").style.setProperty("--canvas", `${high}px`);
  else $("strategy").style.removeProperty("--canvas");
  const rows = app.site?.race.drivers.length || 22;
  document
    .querySelector(".tower")
    .style.setProperty("--row", narrow.matches ? "26px" : `${Math.max(14, Math.min(26, (high - 76 - 54) / rows))}px`);
  const view = world || track;
  if (!view) return;
  view.resize();
  if (narrow.matches)
    return view.setFree({
      x: 26,
      y: intro.bottom - stage.top + 34,
      w: stage.width - 52,
      h: deck.top - intro.bottom - 60,
    });
  const left = intro.right + 6,
    right = rect(".tower").left - 34;
  view.setFree({ x: left, y: 100, w: right - left, h: high - 100 - 46 });
}

// --- One tooltip for all charts ---
function tip(html, x, y) {
  const box = $("tip");
  box.hidden = !html;
  if (!html) return;
  box.innerHTML = html;
  const w = box.offsetWidth,
    h = box.offsetHeight;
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
  showSeason(app.site, openRace, inSimulator());
  drawWhy();
  drawCircuit();
  drawUndercut();
  if (fresh()) outcome(...app.shown);
  showMap(current(), app.driver, app.plan, pastStops());
});

// --- The race of the day (web/day.js) ---
function drawDay() {
  const date = today(),
    race = raceOf(date, races),
    kept = load(),
    done = kept?.date === date;
  $("day-button").hidden = false;
  $("day-button").innerHTML =
    `<strong>${+date.slice(8)}</strong><span><b>Race of the day</b><span>${done ? `You finished ${kept.place ? ordinal(kept.place) : "nowhere"}` : race.name.replace("Grand Prix", "GP")}</span></span>`;
}
async function goDay() {
  const date = today(),
    race = raceOf(date, races);
  if (String(app.site.race.id) !== String(race.id)) await loadRace(race.id);
  app.driver = driverOf(date, app.site.race.drivers);
  app.events = [];
  chooseDriver();
  goLive({ seed: seedOf(date), day: date });
}

// --- The tour (web/tour.js): it works the same controls as a visitor ---
const setup = () => copy({ plan: app.plan, grid: app.grid, events: app.events, from: app.from });
function arrange({ plan, grid, events, from }) {
  Object.assign(app, copy({ plan, grid, events, from }));
  $("from").value = from;
  return changed();
}

function showAround() {
  if (app.game || app.waiting) leaveGame();
  const d = app.site.race.drivers[app.driver],
    mine = setup(),
    known = app.site.plans[app.driver],
    real = known || dryPlan();
  let last = null; // how the tour left the controls
  const doing = (work) => async (still) => {
    const more = await work(still);
    if (still()) last = JSON.stringify(setup());
    return more;
  };
  const result = (compare = true) => {
    const [all, realAll] = app.shown,
      { goal } = aim(all, realAll),
      x = percent(all[app.driver][goal]),
      y = percent((realAll || all)[app.driver][goal]);
    const words = { win: "wins", podium: "reaches the podium in", points: "scores points in" }[goal];
    return `${d.last} ${words} ${x} of the races${compare && realAll ? `, with the real strategy ${y}` : ""}.`;
  };
  const steps = [
    {
      at: "#verdict",
      title: "A real race, raced again",
      text: `${d.first} ${d.last} started ${ordinal(d.grid)} in ${app.site.place}. This is what 2,500 simulated races make of ${known ? "the real strategy" : "a usual strategy. The real one can't be simulated, because of rain or an early end"}.`,
      go: doing(() => {
        arrange({ plan: real, grid: d.grid, events: [], from: 0 });
      }),
    },
    {
      at: "#strip",
      clear: "#strip",
      title: "Move the pit stop",
      text: "Drag the white handle, and every race is driven again.",
      go: doing(async (still) => {
        const stop = app.plan.stops[0];
        if (!stop) return;
        const first = stop.lap,
          by = first > 16 ? -1 : 1,
          most = Math.min(8, (app.plan.stops[1]?.lap ?? app.site.race.total) - first - 2);
        for (let k = 1; k <= (by < 0 ? 8 : most) && still(); k++) {
          app.plan.stops[0].lap = first + by * k;
          changed(true);
          await new Promise((done) => setTimeout(done, 110));
        }
        if (!still()) return;
        await changed();
        return `With the stop on lap ${app.plan.stops[0].lap} instead of ${first}, ${result()}`;
      }),
    },
    {
      at: "#events",
      clear: "#strip",
      title: "Send out the safety car",
      text: "Press the lane on any lap. Everybody slows down, so a stop costs less time.",
      go: doing(async () => {
        const lap = Math.max(3, (real.stops[0]?.lap ?? 20) - 6);
        app.plan = copy(real);
        app.events = fits(lap, "SC") ? [{ lap, kind: "SC" }] : [];
        await changed();
        return `The safety car now comes on lap ${lap}, a few laps before the ${known ? "real" : "planned"} stop. Without a change of plan, ${result(false)}`;
      }),
    },
    {
      at: "#best",
      title: "Let it search",
      text: "It races about a dozen strategies against each other. The best few meet in a final.",
      go: doing(async () => {
        await findBest();
        return `It chose ${describe(app.plan)}. With that, ${result()}`;
      }),
    },
    {
      at: "#views",
      title: "Ride along",
      text: "The circuit has its real hills. Behind the car, you see them the way the driver does.",
      go: () => $("view-car").click(),
    },
    {
      at: "#go-live",
      title: "Now it is your turn",
      text: "Race it live puts you on the pit wall. Further down: how the race was won, the title fight and the camera that knows the teams.",
    },
  ].filter((s) => document.querySelector(s.at).offsetParent);
  startTour(steps, () => {
    if (world?.mode === "car") $("view-circuit").click();
    if (JSON.stringify(setup()) === last) arrange(mine); // what the visitor changed meanwhile stays
  });
}

// --- Buttons ---
$("tour").onclick = showAround;
setupPicker();
$("race-button").onclick = () => pickRace(races, app.site.race.id, (id) => loadRace(id));
$("driver-button").onclick = () =>
  pickDriver(app.site.race.drivers, Number(String(app.site.race.id).slice(0, 4)), app.driver, (i) => {
    app.driver = i;
    chooseDriver();
  });
$("share").onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    $("share").textContent = "Link copied";
  } catch {
    $("share").textContent = "Copy it from the address bar";
  }
  setTimeout(() => ($("share").textContent = "Copy link"), 2000);
};
$("real-strip").onpointerdown = (e) => {
  // go to a lap of the race that is shown
  const box = $("real-strip").getBoundingClientRect(),
    to = (e) => (app.clock = Math.max(0, Math.min(0.999, (e.clientX - box.left) / box.width)) * app.site.race.total);
  const stop = () => {
    removeEventListener("pointermove", to);
    removeEventListener("pointerup", stop);
    removeEventListener("pointercancel", stop);
  };
  to(e);
  addEventListener("pointermove", to);
  addEventListener("pointerup", stop);
  addEventListener("pointercancel", stop);
};
for (const [id, mode] of [
  ["view-circuit", "circuit"],
  ["view-car", "car"],
])
  $(id).onclick = () => {
    if (!world) return;
    world.mode = mode;
    world.spin = world.lean = 0;
    $("strategy").classList.toggle("riding", mode === "car");
    $("view-circuit").setAttribute("aria-pressed", mode === "circuit");
    $("view-car").setAttribute("aria-pressed", mode === "car");
  };
new IntersectionObserver(([e]) => (app.inView = e.isIntersecting)).observe($("track"));
$("film-it").onclick = filmIt;
$("day-button").onclick = goDay;
$("go-live").onclick = () => goLive();
$("game-leave").onclick = leaveGame;
$("game-play").onclick = () => setPlaying(!app.playing);
document.querySelectorAll(".box-now [data-tyre]").forEach((b) => (b.onclick = () => pressTyre(+b.dataset.tyre)));
document.querySelectorAll("[data-speed]").forEach(
  (b) =>
    (b.onclick = () => {
      app.speed = b.dataset.speed;
      document.querySelectorAll("[data-speed]").forEach((o) => o.setAttribute("aria-pressed", o === b));
    }),
);
$("add-stop").onclick = addStop;
$("events").onpointerdown = sendOut;
$("grid-up").onclick = () => moveGrid(-1);
$("grid-down").onclick = () => moveGrid(1);
$("best").onclick = findBest;
$("copy-real").onclick = () => {
  app.plan = copy(app.site.plans[app.driver]);
  app.grid = app.site.race.drivers[app.driver].grid;
  app.events = [];
  changed();
};
$("from").oninput = (e) => {
  app.from = +e.target.value;
  showFrom();
};
$("from").onchange = (e) => takeOver(+e.target.value);
$("play").onclick = () => setPlaying(!app.playing);
function setPlaying(on) {
  app.playing = on;
  for (const b of [$("play"), $("game-play")]) {
    b.classList.toggle("paused", !on);
    b.setAttribute("aria-label", on ? "Pause" : "Play");
  }
}
for (const [id, show] of [
  ["show-real", "real"],
  ["show-plan", "plan"],
])
  $(id).onclick = () => {
    app.show = show;
    $("show-real").setAttribute("aria-pressed", show === "real");
    $("show-plan").setAttribute("aria-pressed", show === "plan");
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
    const { race, chances } = app.site,
      seen = names.map((n) => race.drivers.findIndex((d) => d.name === n));
    const order = [...seen, ...race.drivers.map((_, i) => i).filter((i) => !seen.includes(i))];
    const win = orderChances(
      live,
      order.map((i) => chances[0].win[i]),
      lap,
      race.total,
    );
    return order.map((i, k) => ({ d: race.drivers[i], win: win[k] })).sort((a, b) => b.win - a.win);
  },
});

// --- Start ---
const [live, races] = await Promise.all(
  ["data/live.json", "data/index.json"].map(async (file) => (await fetch(file)).json()),
);
setPlaying(app.playing);
const wanted = asked();
setSpace();
setupMap({
  tip,
  percent,
  use: (plan) => {
    app.plan = { start: app.from ? app.plan.start : plan.start, stops: [...pastStops(), ...copy(plan.stops)] };
    changed();
  },
});
await loadRace(races.some((r) => String(r.id) === wanted.race) ? wanted.race : races.at(-1).id, wanted);
$("strategy").classList.remove("waiting");
setSpace();
document.fonts.ready.then(setSpace);
requestAnimationFrame(frame);
drawDay();
if (wanted.day) goDay();
else if (wanted.live) goLive(wanted.live);
showProof(tip).catch(() => {
  $("proof").hidden = true;
});
