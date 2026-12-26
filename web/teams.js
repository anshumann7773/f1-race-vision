// The colour of each team: as it shines on dark, and a tone that is readable on white.
const PAINT = {
  ferrari: ["#e8303c", "#c8001a"],
  mclaren: ["#ff8000", "#c75700"],
  mercedes: ["#27d3bd", "#007e6e"],
  red_bull: ["#4a78f0", "#1f46b8"],
  rb: ["#8ea6f5", "#3b5fdb"],
  williams: ["#3f83ff", "#0a45e0"],
  aston_martin: ["#1fa58f", "#00705f"],
  alpine: ["#2ba6ee", "#0077bd"],
  haas: ["#d5d8dc", "#b0101f"],
  audi: ["#b9c0c5", "#4f565b"],
  cadillac: ["#c9b27a", "#4a4c51"],
  sauber: ["#3ddc58", "#00800f"],
};

export function paintOf(team, season) {
  const [glow, mark] = PAINT[team === "audi" && season < 2026 ? "sauber" : team] || ["#c3c8ce", "#3d4247"];
  return { glow, mark, on: textOn(glow) };
}

export function mix(a, b, part) {
  const n = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)),
    x = n(a),
    y = n(b);
  return `#${x
    .map((v, i) =>
      Math.round(v + (y[i] - v) * part)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

// Black or white, whichever can be read better on this colour.
export function textOn(hex) {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.2 ? "#000000" : "#ffffff";
}
