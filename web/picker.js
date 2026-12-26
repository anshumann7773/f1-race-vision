// The two large choices, race and driver, each as a full page of tiles.
import { paintOf } from "./teams.js";

const $ = (id) => document.getElementById(id);
export const day = (date) =>
  new Date(`${date}T12:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function drawing(points, wide = 120, high = 84) {
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]),
    w = Math.max(...xs) - Math.min(...xs),
    h = Math.max(...ys) - Math.min(...ys);
  const k = Math.min((wide - 8) / w, (high - 8) / h),
    x0 = (wide - w * k) / 2 - Math.min(...xs) * k,
    y0 = (high - h * k) / 2 - Math.min(...ys) * k;
  return `<svg viewBox="0 0 ${wide} ${high}" aria-hidden="true"><path d="M${points.map(([x, y]) => `${(x * k + x0).toFixed(1)} ${(y * k + y0).toFixed(1)}`).join("L")}z"/></svg>`;
}

function open(title, parts) {
  const box = $("picker");
  $("picker-title").textContent = title;
  $("picker-body").replaceChildren(...parts);
  box.showModal();
  box.scrollTop = 0;
  (box.querySelector("[aria-current]") || box.querySelector(".tile"))?.focus();
}

export function setupPicker() {
  const box = $("picker");
  $("picker-close").onclick = () => box.close();
  box.onclick = (e) => {
    if (e.target === box) box.close();
  };
}

function tile(html, chosen, pick) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "tile";
  b.innerHTML = html;
  if (chosen) b.setAttribute("aria-current", "true");
  b.onclick = () => {
    $("picker").close();
    pick();
  };
  return b;
}

export function pickRace(races, current, pick) {
  const seasons = [...new Set(races.map((r) => String(r.id).slice(0, 4)))].sort().reverse();
  open(
    "Choose a race",
    seasons.map((year) => {
      const part = document.createElement("section"),
        grid = document.createElement("div");
      part.innerHTML = `<h3>${year}</h3>`;
      grid.className = "tiles races";
      grid.append(
        ...races
          .filter((r) => String(r.id).startsWith(year))
          .map((r) =>
            tile(
              `${drawing(r.outline)}<b>${r.name.replace(" Grand Prix", "")}</b><span>Won by ${r.winner}${r.wet > 0.05 ? ", rain" : ""}</span>`,
              r.id === current,
              () => pick(r.id),
            ),
          ),
      );
      part.append(grid);
      return part;
    }),
  );
}

export function pickDriver(drivers, season, current, pick) {
  const grid = document.createElement("div");
  grid.className = "tiles drivers";
  const order = drivers.map((d, i) => ({ d, i })).sort((a, b) => a.d.finish - b.d.finish);
  grid.append(
    ...order.map(({ d, i }) => {
      const paint = paintOf(d.team, season);
      const t = tile(
        `<strong>${d.number}</strong><b>${d.first} ${d.last}</b><span>${d.retired ? "Retired" : `Finished ${place(d.finish)}`} from ${d.grid === 1 ? "pole" : place(d.grid)}</span>`,
        i === current,
        () => pick(i),
      );
      t.style.setProperty("--c", paint.glow);
      return t;
    }),
  );
  open("Choose a driver", [grid]);
}

export const place = (n) => n + (n % 100 > 10 && n % 100 < 14 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
