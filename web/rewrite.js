// "Rewrite the season": every result of the year in one table. Press one to change it.
import { ordinal } from "./game.js";
import { RULES, orderOf, standings, turningPoints } from "./season_sums.js";

const $ = (id) => document.getElementById(id),
  ROWS = 10;
const asked = new URLSearchParams(location.search); // read before the page writes its own address
const state = { year: null, rules: "now", changes: {}, off: [], all: false };
let data = null,
  titles = null,
  me = "";

export async function showRewrite(site, driver) {
  [data, titles] = [
    data ?? (await (await fetch("data/season.json")).json()),
    titles ?? (await (await fetch("data/title.json")).json()),
  ];
  const year = String(site.race.id).slice(0, 4),
    first = !state.year;
  $("rewrite").hidden = !data[year];
  if (!data[year]) return;
  me = site.race.drivers[driver].code;
  if (year !== state.year) Object.assign(state, { year, changes: {}, off: [], all: false });
  if (first && (asked.has("swap") || asked.has("off") || asked.has("rules"))) {
    fromLink();
    requestAnimationFrame(() => $("rewrite").scrollIntoView());
  }
  draw();
}

const people = () => titles[state.year].drivers,
  season = () => data[state.year];
const touched = () => state.rules !== "now" || state.off.length > 0 || Object.keys(state.changes).length > 0;

function draw() {
  const now = standings(season(), state),
    real = standings(season()),
    before = new Map(real.map((d, k) => [d.i, k]));
  const names = people(),
    races = season().races,
    mine = now.findIndex((d) => names[d.i].code === me);
  const shown = now.filter((_, k) => state.all || k < ROWS || k === mine);
  $("rewrite-text").innerHTML = inWords(now, real);
  $("rewrite-rules").innerHTML = Object.entries(RULES)
    .map(
      ([key, r]) =>
        `<button type="button" data-rules="${key}" aria-pressed="${key === state.rules}">${r.name}</button>`,
    )
    .join("");
  $("rewrite-reset").disabled = $("rewrite-share").disabled = !touched();
  const head = races
    .map(
      (r) =>
        `<th scope="col"><button type="button" data-off="${r.race}" aria-pressed="${state.off.includes(r.race)}" aria-label="Leave out the ${r.name}" title="Leave out the ${r.name}">${r.short}</button></th>`,
    )
    .join("");
  const rows = shown
    .map((d) => {
      const who = names[d.i],
        k = now.indexOf(d),
        moved = before.get(d.i) - k;
      const cells = d.places
        .map((place, q) => {
          const race = races[q],
            changed = state.changes[race.race]?.[d.i] !== undefined;
          if (place === null) return "<td></td>";
          const kind = !place
            ? "none"
            : place === 1
              ? "first"
              : place <= 3
                ? "podium"
                : RULES[state.rules].points[place - 1]
                  ? "points"
                  : "none";
          return `<td><button type="button" class="${kind}${changed ? " changed" : ""}${state.off.includes(race.race) ? " off" : ""}" data-cell="${d.i}.${q}" aria-label="${who.last}, ${race.name}: ${place ? ordinal(place) : "out"}. Press to change">${place || "–"}</button></td>`;
        })
        .join("");
      return `<tr${who.code === me ? ' class="me"' : ""}><th scope="row"><i style="--c:${who.colour}"></i><span>${k + 1}</span>${who.last}</th>${cells}<td class="sum"><b>${d.points}</b></td><td class="moved">${moved ? `${moved > 0 ? "▲" : "▼"} ${Math.abs(moved)}` : ""}</td></tr>`;
    })
    .join("");
  const box = $("rewrite-table"),
    left = box.scrollLeft;
  box.innerHTML = `<table><thead><tr><th scope="col"><span class="hide">Driver</span></th>${head}<th scope="col">${state.rules === "wins" ? "Wins" : "Points"}</th><th scope="col"><span class="hide">Places gained</span></th></tr></thead><tbody>${rows}</tbody></table>`;
  box.scrollLeft = left;
  $("rewrite-all").textContent = state.all ? `Show the first ${ROWS}` : `Show all ${now.length} drivers`;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
function inWords(now, real) {
  const names = people(),
    word = state.rules === "wins" ? "win" : "point",
    [a, b] = now,
    lead = a.points - b.points,
    name = (d) => `<b>${names[d.i].last}</b>`;
  const by = lead ? `${plural(lead, word)} ahead of ${name(b)}` : `level with ${name(b)} but with the better results`;
  if (touched())
    return a.i === real[0].i ? `${name(a)} is still champion, ${by}.` : `Now ${name(a)} is champion, ${by}.`;
  const turns = turningPoints(season()),
    races = season().races;
  if (!turns.length) return `${name(a)} won the title, ${by}. No single result of a rival would have changed that.`;
  const rival = turns[0].driver,
    his = turns.filter((t) => t.driver === rival),
    example = his.find((t) => t.was && t.by === 1) || his[0];
  return `${name(a)} won the title, ${by}. One better result in any of ${his.length} races would have made ${name({ i: rival })} champion, for example ${ordinal(example.place)} instead of ${example.was ? ordinal(example.was) : "out"} in the ${races[example.k].name}.`;
}

// --- Choosing another place ---
function choose(button) {
  const [i, q] = button.dataset.cell.split(".").map(Number),
    race = season().races[q],
    who = people()[i],
    box = $("rewrite-pick");
  const order = orderOf(race, state.changes[race.race]),
    place = order.in.indexOf(i) + 1,
    most = order.in.length + (place ? 0 : 1),
    changed = state.changes[race.race]?.[i] !== undefined;
  box.innerHTML = `<b>${who.last}, ${race.name}</b><div>${Array.from({ length: most }, (_, k) => `<button type="button" data-place="${k + 1}" aria-pressed="${k + 1 === place}">${k + 1}</button>`).join("")}</div><footer><button type="button" data-place="0" aria-pressed="${!place}">Out of the race</button>${changed ? '<button type="button" data-place="was">As it was</button>' : ""}</footer>`;
  box.hidden = false;
  const r = button.getBoundingClientRect(),
    w = box.offsetWidth,
    h = box.offsetHeight;
  box.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
  box.style.top = `${r.bottom + h + 14 < innerHeight ? r.bottom + 6 : Math.max(8, r.top - h - 6)}px`;
  (box.querySelector("[aria-pressed=true]") || box.querySelector("button")).focus({ preventScroll: true });
  const back = () => $("rewrite-table").querySelector(`[data-cell="${i}.${q}"]`)?.focus({ preventScroll: true });
  const close = () => {
    box.hidden = true;
    removeEventListener("pointerdown", outside, true);
    removeEventListener("scroll", close);
    removeEventListener("keydown", key);
  };
  const outside = (e) => {
    if (!box.contains(e.target)) close();
  };
  const key = (e) => {
    if (e.key === "Escape") {
      close();
      back();
    }
  };
  box.onclick = (e) => {
    const to = e.target.closest("[data-place]")?.dataset.place;
    if (to === undefined) return;
    const moves = { ...state.changes[race.race] };
    if (to === "was" || +to === race.in.indexOf(i) + 1) delete moves[i];
    else moves[i] = +to;
    if (Object.keys(moves).length) state.changes[race.race] = moves;
    else delete state.changes[race.race];
    close();
    draw();
    back();
  };
  setTimeout(() => {
    addEventListener("pointerdown", outside, true);
    addEventListener("scroll", close, { passive: true });
    addEventListener("keydown", key);
  });
}

// --- The link: ?race=202523&rules=2003&swap=202502VER3.202506NOR0&off=202511 ---
function link() {
  const q = new URLSearchParams({ race: season().races.at(-1).race, driver: me }),
    names = people();
  if (state.rules !== "now") q.set("rules", state.rules);
  const swaps = Object.entries(state.changes).flatMap(([race, moves]) =>
    Object.entries(moves).map(([i, place]) => race + names[i].code + place),
  );
  if (swaps.length) q.set("swap", swaps.join("."));
  if (state.off.length) q.set("off", state.off.join("."));
  return `${location.origin}${location.pathname}?${q}`;
}
function fromLink() {
  const names = people(),
    races = new Map(season().races.map((r) => [r.race, r]));
  if (RULES[asked.get("rules")]) state.rules = asked.get("rules");
  for (const [, race, code, place] of (asked.get("swap") || "").matchAll(/(\d{6})([A-Z]{3})(\d+)/g)) {
    const i = names.findIndex((d) => d.code === code),
      r = races.get(+race);
    if (r && (r.in.includes(i) || r.out.includes(i)) && +place <= r.in.length + 1)
      (state.changes[race] ??= {})[i] = +place;
  }
  state.off = (asked.get("off") || "")
    .split(".")
    .map(Number)
    .filter((r) => races.has(r));
}

$("rewrite").onclick = (e) => {
  const b = e.target.closest("button"),
    at = b?.dataset;
  if (!b || b.closest("#rewrite-pick")) return;
  if (at.cell) return choose(b);
  if (at.rules) {
    state.rules = at.rules;
    draw();
    $("rewrite-rules").querySelector("[aria-pressed=true]").focus({ preventScroll: true });
  }
  if (at.off) {
    const race = +at.off;
    state.off = state.off.includes(race) ? state.off.filter((r) => r !== race) : [...state.off, race];
    draw();
    $("rewrite-table").querySelector(`[data-off="${race}"]`).focus({ preventScroll: true });
  }
  if (b.id === "rewrite-reset") {
    Object.assign(state, { rules: "now", changes: {}, off: [] });
    draw();
  }
  if (b.id === "rewrite-all") {
    state.all = !state.all;
    draw();
  }
  if (b.id === "rewrite-share")
    navigator.clipboard
      .writeText(link())
      .then(
        () => "Link copied",
        () => "Copying is not allowed here",
      )
      .then((said) => {
        b.textContent = said;
        setTimeout(() => (b.textContent = "Copy link"), 2000);
      });
};
