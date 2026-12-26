// The title fight: every driver's chance to become champion after each race of the season.
import { mix } from "./teams.js";

const $ = (id) => document.getElementById(id),
  f = (x) => x.toFixed(1);
const percent = (v) => (v > 0.995 && v < 1 ? ">99" : v > 0 && v < 0.01 ? "<1" : Math.round(100 * v)) + "%";
let all = null;

// races: the ids of the races that the simulator has.
export async function showSeason(site, openRace, races) {
  all ??= await (await fetch("data/title.json")).json();
  const year = String(site.race.id).slice(0, 4),
    season = all[year];
  $("title").hidden = !season;
  if (!season) return;
  const champion = season.drivers[0]; // they are sorted by their final points
  $("title-title").textContent = `How ${champion.last} won the ${year} title`;
  draw($("title-chart"), season, site.race.id, openRace, races);
}

function draw(box, { drivers, moments }, current, openRace, races) {
  const w = Math.max(320, box.clientWidth),
    small = w < 700,
    h = small ? 330 : Math.max(400, Math.min(560, w * 0.46));
  const left = small ? 34 : 46,
    right = small ? 14 : 24,
    foot = small ? 30 : 40,
    n = moments.length - 1,
    top = 16;
  const x = (k) => left + (k / n) * (w - left - right),
    y = (v) => top + (1 - v) * (h - top - foot);
  const peak = drivers.map((_, i) => Math.max(...moments.map((m) => m.chance[i])));
  const shown = drivers
    .map((_, i) => i)
    .filter((i) => i === 0 || peak[i] >= 0.05)
    .sort((a, b) => peak[b] - peak[a])
    .slice(0, 7);
  const taken = new Set(),
    colour = {};
  for (const i of [...shown].sort((a, b) => a - b)) {
    const d = drivers[i];
    colour[i] = taken.has(d.team) ? mix(d.colour, "#ffffff", 0.6) : lighter(d.colour);
    taken.add(d.team);
  }
  let svg = "",
    names = "";
  for (const v of [0, 0.25, 0.5, 0.75, 1])
    svg += `<path d="M${left} ${f(y(v))}H${w - right}" stroke="var(--night-3)"/><text x="${left - 9}" y="${f(y(v) + 5)}" text-anchor="end">${100 * v}${v === 1 ? "%" : ""}</text>`;
  const here = moments.findIndex((m) => m.race === current);
  svg += `<rect x="${f(x(here) - (small ? 7 : 15))}" y="${top - 8}" width="${small ? 14 : 30}" height="${h - top + 6}" rx="5" fill="var(--night-2)"/>`;
  moments.forEach((m, k) => {
    if (k && (!small || k % 4 === 2 || k === here))
      svg += `<text ${k === here ? 'class="on"' : ""} x="${f(x(k))}" y="${h - 10}" text-anchor="middle" style="font-size:${small ? 12 : Math.min(14, (w / n) * 0.34)}px">${m.short}</text>`;
  });
  const placed = [];
  for (const i of [...shown].reverse()) {
    const points = moments.map((m, k) => [x(k), y(m.chance[i])]);
    const line = points
      .map(([a, b], k) => {
        if (!k) return `M${f(a)} ${f(b)}`;
        const [c, d] = points[k - 1],
          half = (a - c) / 2.4;
        return `C${f(c + half)} ${f(d)} ${f(a - half)} ${f(b)} ${f(a)} ${f(b)}`;
      })
      .join("");
    svg += `<path d="${line}" fill="none" stroke="var(--panel)" stroke-width="${i ? 5 : 7}"/><path d="${line}" fill="none" stroke="${colour[i]}" stroke-width="${i ? 2 : 3.5}" stroke-linecap="round"/>`;
  }
  // The name stands at the highest point that is still free.
  for (const i of shown) {
    const size = i ? (small ? 14 : 16) : small ? 17 : 21,
      wide = drivers[i].last.length * size * 0.56;
    const spots = moments
      .map((m, k) => [k, m.chance[i]])
      .sort((a, b) => b[1] - a[1])
      .slice(0, 9);
    for (const [k, v] of spots) {
      const a = Math.max(left + 4, Math.min(w - right - wide - 4, x(k) - wide / 2)),
        b = v > 0.86 ? y(v) + size + 9 : y(v) - 12,
        room = [a - 5, b - size * 0.8, a + wide + 5, b + 5];
      const cut = shown.some((j) =>
        moments.some((m, q) => {
          const px = x(q),
            py = y(m.chance[j]);
          return px > room[0] && px < room[2] && py > room[1] - 3 && py < room[3] + 3;
        }),
      );
      if (v < 0.05 || cut || placed.some((p) => room[0] < p[2] && room[2] > p[0] && room[1] < p[3] && room[3] > p[1]))
        continue;
      placed.push(room);
      names += `<text x="${f(a)}" y="${f(b)}" style="fill:${colour[i]};stroke:var(--panel);stroke-width:5;paint-order:stroke;font:600 ${size}px Mona">${drivers[i].last}</text>`;
      break;
    }
  }
  if (!names.includes(`>${drivers[0].last}<`))
    names += `<text x="${w - right}" y="${f(y(1) + 34)}" text-anchor="end" style="fill:${colour[0]};stroke:var(--panel);stroke-width:5;paint-order:stroke;font:600 24px Mona">${drivers[0].last}</text>`;
  box.innerHTML = `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Chance to become champion after every race. ${drivers[0].last} won the title.">${svg}${names}<g class="cross" visibility="hidden" pointer-events="none"><path d="M0 ${top}V${h - foot}" stroke="#fff" stroke-width="2"/></g></svg>`;

  const view = box.firstChild,
    cross = view.querySelector(".cross");
  const near = (e) => {
    const r = view.getBoundingClientRect();
    return Math.max(
      0,
      Math.min(n, Math.round(((((e.clientX - r.left) / r.width) * w - left) / (w - left - right)) * n)),
    );
  };
  const missing = (m) => m.race && !races.has(m.race);
  const show = (k) => {
    const m = moments[k],
      old = moments[k - 1],
      order = drivers
        .map((_, i) => i)
        .sort((a, b) => m.chance[b] - m.chance[a] || m.points[b] - m.points[a])
        .slice(0, 6);
    const change = (i) => {
      const c = old ? Math.round(100 * (m.chance[i] - old.chance[i])) : 0;
      return c ? `<em>${c > 0 ? "+" : "−"}${Math.abs(c)}</em>` : "<em></em>";
    };
    $("title-moment").innerHTML =
      `<h3>${k ? m.name : "Before the season"}</h3><p>${k ? `After race ${k} of ${n}${missing(m) ? ". The simulator can’t open it, because half of its lap times are missing." : ""}` : "From the form of the year before"}</p><ol>${order.map((i) => `<li style="--c:${colour[i] || lighter(drivers[i].colour)};--w:${100 * m.chance[i]}%"><span>${drivers[i].last}</span>${change(i)}<b>${percent(m.chance[i])}</b><i></i></li>`).join("")}</ol>`;
  };
  show(here);
  view.onpointermove = (e) => {
    const k = near(e);
    cross.setAttribute("transform", `translate(${f(x(k))})`);
    cross.setAttribute("visibility", "visible");
    show(k);
  };
  view.onpointerleave = () => {
    cross.setAttribute("visibility", "hidden");
    show(here);
  };
  view.onclick = (e) => {
    const m = moments[near(e)];
    if (m.race && !missing(m)) openRace(m.race);
    else show(near(e));
  };
}

// Dark team colours would disappear on black.
function lighter(hex) {
  const light = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16))
    .reduce((s, v, i) => s + v * [0.21, 0.72, 0.07][i], 0);
  return light < 95 ? mix(hex, "#ffffff", 0.3) : hex;
}
