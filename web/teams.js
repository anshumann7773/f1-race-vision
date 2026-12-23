// How each team paints the page: the floor, the text on it, and a tone that is readable on white.
const PAINT = {
  ferrari: ["#c8001a", "#ffffff", "#c8001a"], mclaren: ["#ff7a00", "#000000", "#d95f00"], mercedes: ["#00c2a8", "#000000", "#008573"],
  red_bull: ["#14307f", "#ffffff", "#1f46b8"], rb: ["#d5def3", "#000000", "#3b5fdb"], williams: ["#0a45e0", "#ffffff", "#0a45e0"],
  aston_martin: ["#00594f", "#ffffff", "#00705f"], alpine: ["#0077bd", "#ffffff", "#0077bd"], haas: ["#e4e5e6", "#000000", "#c4122a"],
  audi: ["#a8adb0", "#000000", "#4f565b"], cadillac: ["#2b2c2f", "#ffffff", "#4a4c51"], sauber: ["#00b81a", "#000000", "#00800f"],
};

export function paintOf(team, season) {
  const [floor, text, mark] = PAINT[team === "audi" && season < 2026 ? "sauber" : team] || ["#3d4247", "#ffffff", "#3d4247"];
  return { floor, text, mark, wall: mix(floor, "#000000", text === "#000000" ? 0.42 : 0.5), number: text === "#000000" ? "rgba(0,0,0,.1)" : "rgba(255,255,255,.13)" };
}

export function mix(a, b, part) {
  const n = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)), x = n(a), y = n(b);
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * part).toString(16).padStart(2, "0")).join("")}`;
}

// Black or white, whichever can be read better on this colour.
export function textOn(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.2 ? "#000000" : "#ffffff";
}
