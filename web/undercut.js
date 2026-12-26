// The undercut: the car behind stops first and tries to come out ahead. Every such duel since 2023,
// and the model that was learned from them (strategy/undercut.py), which needs only three numbers.
const $ = (id) => document.getElementById(id),
  NEAR = 5,
  LONGEST = 10;
const HIGH = [58, 40, 34, 30, 28, 28, 28, 28, 28, 28]; // the first rows hold the most duels
let data = null,
  tools = null,
  site = null;
const at = { gap: 1.5, wait: 2 };

const loading = () =>
  (data ??= fetch("data/undercut.json")
    .then((r) => r.json())
    .then((d) => ({
      ...d,
      duels: d.duels.map(([race, behind, ahead, lap, gap, wait, after]) => ({
        race,
        behind: d.drivers[behind],
        ahead: d.drivers[ahead],
        lap,
        gap,
        wait,
        after,
        won: after > 0,
      })),
    })));

export const chance = ([start, gap, wait], seconds, laps) =>
  1 / (1 + Math.exp(-(start + gap * seconds + wait * Math.log(laps))));
export const evenGap = ([start, gap, wait], laps) => -(start + wait * Math.log(laps)) / gap;

// The real duels that were most like this one. A lap more matters most when the answer comes soon.
export const similar = (duels, gap, wait, count = 4) => {
  const apart = (d) => Math.hypot(d.gap - gap, 1.6 * Math.log(d.wait / wait));
  return [...duels].sort((a, b) => apart(a) - apart(b)).slice(0, count);
};

// For the radio in the live race: (gap, wait) => chance.
export const adviser = async () => {
  const { weights } = await loading();
  return (gap, wait) => chance(weights, gap, wait);
};

export async function showUndercut(given, { tip, open, races }) {
  site = given;
  tools = { tip, open, races };
  const known = await loading();
  if (site !== given) return;
  $("duel-gap").oninput = $("duel-wait").oninput = () => {
    at.gap = +$("duel-gap").value;
    at.wait = +$("duel-wait").value;
    draw(known);
  };
  words(known);
  draw(known);
}

const pc = (v) => `${Math.round(100 * v)}%`,
  laps = (n) => (n === 1 ? "one lap later" : `${n} laps later`);
const share = (list) => `${list.filter((d) => d.won).length} of ${list.length}`;

function words({ duels, races, test, even }) {
  const here = duels.filter((d) => d.race === site.race.id),
    circuit =
      races[site.race.id]?.[1] ??
      Object.values(races).find((r) => r[0] === site.race.name.replace(" Grand Prix", ""))?.[1];
  const always = duels.filter((d) => circuit && races[d.race][1] === circuit);
  $("undercut-text").innerHTML =
    `If the answer comes on the next lap, an undercut needs a gap below <b>${even[0].toFixed(1)} seconds</b> to work every second time. If it comes three laps later, <b>${even[2].toFixed(1)} seconds</b> are enough.`;
  $("undercut-here").textContent = here.length
    ? `In this race, ${share(here)} undercuts worked.${always.length > here.length ? ` At this circuit since 2023, it was ${share(always)}.` : ""}`
    : always.length
      ? `Nobody had such a duel in this race. At this circuit since 2023, ${share(always)} undercuts worked.`
      : "Nobody has had such a duel at this circuit since 2023.";
  $("undercut-key").hidden = !here.length;
  $("undercut-test").textContent =
    `The chance comes from the gap and the laps until the answer. For ${test.tested} duels in races it had not seen, the model foresaw the right end in ${pc(test.model.right)}, against ${pc(test.gap_only.right)} from the gap alone.`;
}

function draw({ duels, weights, races }) {
  const { tip, open, races: ready } = tools,
    box = $("undercut-chart"),
    w = Math.max(300, box.clientWidth),
    small = w < 560,
    ROWS = HIGH.map((r) => Math.round(r * (small ? 1 : 1.4)));
  const left = small ? 62 : 104,
    right = 8,
    top = 26,
    x = (gap) => left + (gap / NEAR) * (w - left - right),
    f = (v) => v.toFixed(1);
  const edge = ROWS.reduce((list, r) => [...list, list.at(-1) + r], [top]),
    middle = (wait) => (edge[wait - 1] + edge[wait]) / 2;
  const seen = {},
    spots = duels.map((d) => {
      // side by side where several have the same numbers
      const key = `${d.wait} ${Math.round(d.gap / (small ? 0.2 : 0.1))}`,
        k = (seen[key] = (seen[key] ?? -1) + 1),
        room = ROWS[d.wait - 1] / 2 - 6;
      const away = Math.ceil(k / 2) * 8 * (k % 2 ? 1 : -1);
      return [
        x(d.gap) + (Math.abs(away) > room ? 4 : 0),
        middle(d.wait) + (Math.abs(away) > room ? away % room : away),
      ];
    });
  let svg = "<defs>",
    field = "",
    marks = "";
  for (let wait = 1; wait <= LONGEST; wait++) {
    svg += `<linearGradient id="duel${wait}">${[0, 0.2, 0.4, 0.6, 0.8, 1].map((s) => `<stop offset="${s}" stop-color="#fff" stop-opacity="${(0.02 + 0.2 * chance(weights, s * NEAR, wait)).toFixed(3)}"/>`).join("")}</linearGradient>`;
    const even = Math.max(0, Math.min(NEAR, evenGap(weights, wait)));
    field += `<rect x="${left}" y="${edge[wait - 1] + 1}" width="${f(w - left - right)}" height="${ROWS[wait - 1] - 2}" rx="3" fill="url(#duel${wait})"/>`;
    marks += `<path d="M${f(x(even))} ${edge[wait - 1] + 1}V${edge[wait] - 1}" stroke="#fff" stroke-width="2"/>`;
    field += `<text x="${left - 12}" y="${middle(wait) + 4.5}" text-anchor="end"${wait === at.wait ? ' class="on"' : ""}>${small ? wait : wait === 1 ? "Next lap" : `${wait} laps`}</text>`;
  }
  svg += `</defs>${field}${marks}<text x="0" y="12">${small ? "Laps until the answer" : "The answer comes after"}</text><text x="${f(x(evenGap(weights, 1)) + 0)}" y="${top - 8}" text-anchor="${small ? "start" : "middle"}" class="on">${small ? "" : "Even chance"}</text>`;
  for (let s = 0; s <= NEAR; s++)
    svg += `<text x="${f(x(s))}" y="${edge.at(-1) + 20}" text-anchor="${s === NEAR ? "end" : "middle"}">${s}${s === NEAR ? " s" : ""}</text>`;
  svg += `<text x="${w - right}" y="${edge.at(-1) + 42}" text-anchor="end">Gap to the car ahead, one lap before the stop</text>`;
  const dot = (d, k) => {
    const mine = d.race === site.race.id,
      colour = mine ? "var(--glow)" : d.won ? "#eceae6" : "#8b939d",
      r = mine ? 5 : 3.4;
    return `<circle data-k="${k}" cx="${f(spots[k][0])}" cy="${f(spots[k][1])}" r="${r}" fill="${d.won ? colour : "var(--night)"}" stroke="${colour}" stroke-width="1.5"/>`;
  };
  const order = duels.map((d, k) => [d, k]).sort((a, b) => (a[0].race === site.race.id) - (b[0].race === site.race.id));
  svg += order.map(([d, k]) => dot(d, k)).join("");
  svg += `<g pointer-events="none"><path d="M${f(x(at.gap))} ${top}V${edge.at(-1)}" stroke="#fff" stroke-opacity=".35"/><circle cx="${f(x(at.gap))}" cy="${middle(at.wait)}" r="10" fill="none" stroke="var(--night)" stroke-width="6"/><circle cx="${f(x(at.gap))}" cy="${middle(at.wait)}" r="10" fill="none" stroke="#fff" stroke-width="2.5"/></g>`;
  box.innerHTML = `<svg viewBox="0 0 ${w} ${edge.at(-1) + 48}" role="img" aria-label="${duels.length} undercuts by gap and laps until the answer. ${share(duels)} worked.">${svg}</svg>`;

  $("duel-gap").value = at.gap;
  $("duel-wait").value = at.wait;
  $("duel-gap").setAttribute("aria-valuetext", `${at.gap.toFixed(1)} seconds`);
  $("duel-wait").setAttribute("aria-valuetext", laps(at.wait));
  $("duel-gap-says").textContent = `${at.gap.toFixed(1)} seconds`;
  $("duel-wait-says").textContent = laps(at.wait);
  $("duel-chance").textContent = pc(chance(weights, at.gap, at.wait));
  const near = similar(duels, at.gap, at.wait),
    where = (d) => `${races[d.race][0]} GP ${String(d.race).slice(0, 4)}`;
  $("duel-like").innerHTML = near
    .map((d, k) => {
      const row = `<b>${d.behind} on ${d.ahead}</b><span>${where(d)}, lap ${d.lap}. ${d.gap.toFixed(1)} s behind, answer after ${d.wait === 1 ? "one lap" : `${d.wait} laps`}</span><em class="${d.won ? "won" : ""}">${d.won ? "Got past" : "Did not"}</em>`;
      return `<li>${ready.has(d.race) ? `<button type="button" data-near="${k}" aria-label="Open ${where(d)}: ${d.behind} on ${d.ahead}">${row}</button>` : `<div>${row}</div>`}</li>`;
    })
    .join("");
  $("duel-like").onclick = (e) => {
    const b = e.target.closest("[data-near]");
    if (b) open(near[b.dataset.near].race);
  };

  const view = box.firstChild,
    place = (e) => {
      const r = box.firstElementChild.getBoundingClientRect(),
        px = ((e.clientX - r.left) * w) / r.width,
        py = ((e.clientY - r.top) * w) / r.width;
      at.gap = Math.max(0.1, Math.min(NEAR, Math.round(((px - left) / (w - left - right)) * NEAR * 10) / 10));
      at.wait = Math.max(
        1,
        Math.min(
          LONGEST,
          edge.findIndex((y, k) => k && py < y) === -1 ? LONGEST : edge.findIndex((y, k) => k && py < y),
        ),
      );
      draw({ duels, weights, races });
    };
  view.onpointerdown = (e) => {
    if (e.button) return;
    tip("");
    place(e);
    if (e.pointerType === "touch") return; // there a drag scrolls the page
    const move = (m) => place(m),
      up = () => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
      };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    e.preventDefault();
  };
  view.onpointermove = (e) => {
    const d = duels[e.target.dataset?.k];
    if (!d || e.buttons) return tip("");
    tip(
      `${d.behind} on ${d.ahead}<p>${where(d)}, lap ${d.lap}</p><table><tr><td>Gap</td><td>${d.gap.toFixed(1)} s</td></tr><tr><td>Answer</td><td>${laps(d.wait)}</td></tr><tr><td>Afterwards</td><td>${Math.abs(d.after).toFixed(1)} s ${d.won ? "ahead" : "behind"}</td></tr></table>`,
      e.clientX,
      e.clientY,
    );
  };
  view.onpointerleave = () => tip("");
}
