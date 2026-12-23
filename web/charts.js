// The two charts of the race: finishing places as bars, and the chances of winning as a river.
import { mix, textOn } from "./teams.js";

const f = (x) => x.toFixed(1);

export function drawPlaces(box, mine, real, tip) {
  const w = Math.max(320, Math.min(980, box.clientWidth || 760)), h = w < 500 ? 300 : 370, low = 74, n = mine.places.length, step = w / n;
  const most = Math.max(0.12, ...mine.places, ...(real ? real.places : []));
  const y = (p) => h - low - (p / most) * (h - low - 28);
  const top = mine.places.indexOf(Math.max(...mine.places));
  let svg = "";
  mine.places.forEach((p, i) => {
    const high = y(p), bottom = h - low, x = i * step + 2, wide = step - 4, r = Math.max(0, Math.min(4, (bottom - high) / 2));
    svg += `<path d="M${f(x)} ${bottom}V${f(high + r)}q0-${r} ${r}-${r}H${f(x + wide - r)}q${r} 0 ${r} ${r}V${bottom}z" fill="var(--mark)"/>`;
    if (real) svg += `<path d="M${f(x - 2)} ${f(y(real.places[i]))}h${f(wide + 4)}" stroke="var(--paper)" stroke-width="6.5"/><path d="M${f(x)} ${f(y(real.places[i]))}h${f(wide)}" stroke="var(--ink)" stroke-width="3"/>`;
    if (i === top) svg += `<text class="on" x="${f(x + wide / 2)}" y="${f(Math.min(high, real ? y(real.places[i]) : high) - 10)}" text-anchor="middle" style="font-size:17px">${Math.round(p * 100)}%</text>`;
    if (step > 22 || i % 2 === 0) svg += `<text x="${f(x + wide / 2)}" y="${h - low + 22}" text-anchor="middle">${i + 1}</text>`;
    svg += `<rect data-i="${i}" x="${f(i * step)}" y="0" width="${f(step)}" height="${h - low + 26}" fill="transparent"/>`;
  });
  // What the places are worth, with the sum of their chances.
  const tight = w < 500 ? ' style="font-size:12px"' : "";
  for (const [from, to, name] of [[0, 3, "Podium"], [3, 10, "Points"], [10, n, "No points"]]) {
    const sum = mine.places.slice(from, to).reduce((a, b) => a + b, 0), a = from * step + 2, b = to * step - 2;
    svg += `<path d="M${f(a)} ${h - low + 36}H${f(b)}" stroke="var(--ink)" stroke-width="2"/><text class="on" x="${f(a)}" y="${h - low + 57}"${tight}>${Math.round(100 * sum)}%</text><text x="${f(a)}" y="${h - low + 74}"${tight}>${name}</text>`;
  }
  box.innerHTML = `<svg viewBox="0 0 ${w} ${h + 4}" role="img" aria-label="Chance of each finishing place. Average place ${mine.place.toFixed(1)}${real ? `, with the real strategy ${real.place.toFixed(1)}` : ""}.">${svg}</svg>`;
  box.onpointermove = (e) => {
    const i = e.target.dataset?.i;
    if (i === undefined) return tip("");
    const share = (r) => `${(r.places[i] * 100).toFixed(1)}%`;
    tip(`Place ${+i + 1}<table><tr><td>Your strategy</td><td>${share(mine)}</td></tr>${real ? `<tr><td>The real one</td><td>${share(real)}</td></tr>` : ""}</table>`, e.clientX, e.clientY);
  };
  box.onpointerleave = () => tip("");
}

const pen = document.createElement("canvas").getContext("2d");
function wideness(text, size) {
  pen.font = `italic 850 ${size}px Mona`; pen.fontStretch = "condensed";
  return pen.measureText(text).width;
}

// A smooth curve through points that never swings beyond them (monotone cubic, Fritsch and Carlson).
function slopes(x, y) {
  const n = x.length, d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((y[i + 1] - y[i]) / (x[i + 1] - x[i]));
  for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]));
  return m;
}
function curve(x, y, back) {
  const m = slopes(x, y), out = [], n = x.length;
  for (let k = 0; k < n - 1; k++) {
    const i = back ? n - 1 - k : k, j = back ? i - 1 : i + 1, h = (x[j] - x[i]) / 3;
    out.push(`C${f(x[i] + h)} ${f(y[i] + m[i] * h)} ${f(x[j] - h)} ${f(y[j] - m[j] * h)} ${f(x[j])} ${f(y[j])}`);
  }
  return out.join("");
}

export function drawRiver(box, site, { onPick, moment }) {
  const { race, chances, laps } = site, total = race.total, small = box.clientWidth < 700;
  const w = Math.max(320, box.clientWidth), high = small ? 340 : Math.max(420, Math.min(640, w * 0.44)), low = 34, head = 30, h = high + low;
  // Everybody who once had a real chance gets a colour of their own, the rest share one.
  const peak = race.drivers.map((_, i) => Math.max(...chances.map((c) => c.win[i])));
  const winner = race.drivers.findIndex((d) => d.finish === 1);
  const order = [winner, ...race.drivers.map((_, i) => i).filter((i) => peak[i] >= 0.1 && i !== winner).sort((a, b) => peak[b] - peak[a]).slice(0, 7)];
  const points = [...chances, { lap: total, win: race.drivers.map((_, i) => +(i === winner)) }];
  const x = points.map((p) => (p.lap / total) * w), at = (lap) => (lap / total) * w;
  let floor = points.map(() => 0), svg = "", labels = "";
  for (const i of [...order, -1]) {
    const d = race.drivers[i], size = (p) => (i >= 0 ? p.win[i] : Math.max(0, 1 - order.reduce((s, k) => s + p.win[k], 0)));
    const from = floor.map((v) => v * high), to = points.map((p, k) => (floor[k] + size(p)) * high);
    const colour = d ? (d.second ? mix(d.colour, "#ffffff", 0.52) : d.colour) : "#4b4e54";
    svg += `<path d="M${f(x[0])} ${f(from[0])}${curve(x, from)}L${f(x.at(-1))} ${f(to.at(-1))}${curve(x, to, true)}z" fill="${colour}" stroke="#000" stroke-width="2.5" stroke-linejoin="round"/>`;
    labels += label(d ? d.last : "Everyone else", x, from, to, textOn(colour), small);
    floor = to.map((v) => v / high);
  }
  const names = { SC: "Safety car", VSC: "Virtual safety car", RED: "Red flag" };
  let free = -1e9;
  for (let lap = 0; lap < laps.length;) {
    const kind = laps[lap].state;
    let end = lap;
    while (end < laps.length && laps[end].state === kind) end++;
    if (kind) {
      const colour = kind === "RED" ? "#ff2d3d" : "#ffc800", text = small ? kind.replace("RED", "Red") : names[kind], a = at(lap), wide = Math.max(5, at(end) - a);
      svg += `<path d="M${f(a)} -7h${f(wide)}" stroke="${colour}" stroke-width="6"/>`;
      const place = Math.min(a, w - (small ? 34 : 130));
      if (place > free) { svg += `<text class="on" x="${f(Math.max(small ? 0 : 0, place))}" y="-17">${text}</text>`; free = place + (small ? 40 : text.length * 8 + 14); }
    }
    lap = end;
  }
  for (let lap = small ? 20 : 10; lap <= total - 3; lap += small ? 20 : 10) svg += `<text x="${f(at(lap))}" y="${h - 8}" text-anchor="middle">${lap}</text>`;
  svg += `<text x="${small ? 18 : 24}" y="${h - 8}">Start</text>`;
  box.innerHTML = `<svg viewBox="0 -${head} ${w} ${h + head}" role="img" aria-label="Chance of winning during the race. ${race.drivers[winner].last} won.">${svg}<g pointer-events="none">${labels}</g><g id="cross" visibility="hidden" pointer-events="none"><path d="M0 0V${high}" stroke="#000" stroke-width="6"/><path d="M0 0V${high}" stroke="#fff" stroke-width="2.5"/></g></svg>`;

  // The list beside it shows the moment under the pointer, or the start.
  const cross = box.querySelector("#cross"), view = box.querySelector("svg");
  const near = (e) => { const r = view.getBoundingClientRect(), lap = ((e.clientX - r.left) / r.width) * total; return chances.reduce((a, b) => (Math.abs(b.lap - lap) < Math.abs(a.lap - lap) ? b : a)); };
  const show = (p) => {
    const best = p.win.map((v, i) => [v, race.drivers[i]]).sort((a, b) => b[0] - a[0]).slice(0, 6);
    const state = p.lap ? names[laps[p.lap - 1]?.state] || "" : `From the grid, ${race.drivers.find((d) => d.grid === 1)?.last || "nobody"} on pole`;
    moment.innerHTML = `<h3>${p.lap ? `After lap ${p.lap} of ${total}` : "Before the start"}</h3><p>${state}</p><ol>${best.map(([v, d]) => `<li style="--c:${d.colour};--w:${100 * v}%"><span>${d.last}</span><b>${v > 0 && v < 0.01 ? "<1" : Math.round(v * 100)}%</b><i></i></li>`).join("")}</ol>`;
  };
  show(chances[0]);
  view.onpointermove = (e) => { const p = near(e); cross.setAttribute("transform", `translate(${at(p.lap)})`); cross.setAttribute("visibility", "visible"); show(p); };
  view.onpointerleave = () => cross.setAttribute("visibility", "hidden");
  view.onclick = (e) => onPick(Math.min(near(e).lap, total - 6));
}

// Puts a name where its colour has room for it, as large as possible, or leaves it out.
function label(text, x, from, to, colour, small) {
  const inside = (v, px) => { let k = 1; while (k < x.length - 1 && x[k] < px) k++; return v[k - 1] + ((v[k] - v[k - 1]) * (px - x[k - 1])) / (x[k] - x[k - 1]); };
  for (let size = small ? 30 : 64; size >= (small ? 14 : 17); size -= size > 30 ? 4 : 2) {
    const wide = wideness(text, size) + size * 0.5;
    let best = null;
    for (let left = small ? 14 : 24; left + wide < x.at(-1) - 12; left += 10) {
      let top = 0, bottom = 1e9;
      for (let k = 0; k <= 8; k++) { const px = left + (wide * k) / 8; top = Math.max(top, inside(from, px)); bottom = Math.min(bottom, inside(to, px)); }
      if (bottom - top > size * 1.02 && (!best || bottom - top > best.room)) best = { room: bottom - top, left, y: (top + bottom) / 2 };
    }
    if (best) return `<text x="${f(best.left + size * 0.25)}" y="${f(best.y + size * 0.35)}" style="fill:${colour};font:italic 850 condensed ${size}px Mona">${text}</text>`;
  }
  return "";
}
