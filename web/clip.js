// Films what is on the circuit right now as a square video that can be posted anywhere.
const SIZE = 1080,
  SECONDS = 10;
const KINDS = [
  ["video/mp4;codecs=avc1.640028", "mp4"],
  ["video/mp4", "mp4"],
  ["video/webm;codecs=vp9", "webm"],
  ["video/webm", "webm"],
];
const kind = () =>
  typeof MediaRecorder === "undefined" ? null : KINDS.find(([type]) => MediaRecorder.isTypeSupported(type));
export const canFilm = () => !!kind() && !!HTMLCanvasElement.prototype.captureStream;

// facts: what the picture says. Every frame, call the returned function right after the circuit was
// drawn, with the part of the canvas to show and the labels on it.
export function film(source, facts, done) {
  const canvas = document.createElement("canvas"),
    c = canvas.getContext("2d"),
    [type, ending] = kind();
  canvas.width = canvas.height = SIZE;
  const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 12e6 }),
    parts = [];
  recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
  recorder.onstop = () => done(new Blob(parts, { type: type.split(";")[0] }), ending);
  let start = null;
  return (now, view, labels, lap) => {
    if (start === null) {
      start = now;
      draw(c, source, facts, view, labels, lap);
      recorder.start(500);
      return true;
    }
    draw(c, source, facts, view, labels, lap);
    if (now - start < SECONDS * 1000) return true;
    if (recorder.state === "recording") recorder.stop();
    return false;
  };
}

function text(c, words, x, y, size, { colour = "#fff", weight = 600, align = "left", most = 1e9 } = {}) {
  c.textAlign = align;
  c.fillStyle = colour;
  do c.font = `${weight} ${size}px Mona`;
  while (c.measureText(words).width > most && (size -= 2) > 14);
  c.fillText(words, x, y);
  return c.measureText(words).width;
}

const NIGHT = "#0a0b0d",
  PANEL = "#101215",
  LINE = "#2a2c31",
  QUIET = "#9aa1aa";

function draw(c, source, facts, view, labels, lap) {
  const deck = 330,
    head = 132,
    high = SIZE - deck,
    edge = 52,
    wide = SIZE - 2 * edge;
  c.fillStyle = NIGHT;
  c.fillRect(0, 0, SIZE, SIZE);
  // The circuit, as large as it fits below the headline.
  const ratio = source.width / source.clientWidth,
    k = Math.min(SIZE / view.w, (high - head) / view.h);
  const x0 = (SIZE - view.w * k) / 2 - view.x * k,
    y0 = head + (high - head - view.h * k) / 2 - view.y * k;
  c.save();
  c.beginPath();
  c.rect(0, 0, SIZE, high);
  c.clip();
  c.drawImage(
    source,
    0,
    0,
    source.width,
    source.height,
    x0,
    y0,
    (source.width / ratio) * k,
    (source.height / ratio) * k,
  );
  for (const l of labels) {
    const size = l.me ? 28 : 23;
    c.font = `600 ${size}px Mona`;
    const w = c.measureText(l.text).width + 20,
      x = x0 + l.x * k - w / 2,
      y = y0 + l.y * k - size - 12;
    c.fillStyle = l.me ? facts.accent : "rgba(10,11,13,.88)";
    c.beginPath();
    c.roundRect(x, y, w, size + 14, 5);
    c.fill();
    c.fillStyle = l.me ? facts.on : "#fff";
    c.textAlign = "left";
    c.fillText(l.text, x + 10, y + size * 1.1);
  }
  c.restore();
  // The headline stays readable when the circuit reaches up to it.
  const shade = c.createLinearGradient(0, 0, 0, head + 60);
  shade.addColorStop(0, NIGHT);
  shade.addColorStop(0.6, "rgba(10,11,13,.85)");
  shade.addColorStop(1, "rgba(10,11,13,0)");
  c.fillStyle = shade;
  c.fillRect(0, 0, SIZE, head + 60);
  text(c, facts.title, edge, 92, 54, { most: wide });
  // The deck: the chance, the strategy and where the race is.
  c.fillStyle = PANEL;
  c.fillRect(0, high, SIZE, deck);
  c.fillStyle = LINE;
  c.fillRect(0, high, SIZE, 2);
  const big = text(c, facts.chance, edge - 4, high + 126, 104, { weight: 550 });
  text(c, facts.words, edge + big + 26, high + 82, 31, { most: wide - big - 30 });
  text(c, facts.compare, edge + big + 26, high + 124, 27, { weight: 400, colour: QUIET, most: wide - big - 30 });
  const top = high + 176,
    tall = 64;
  facts.stints.forEach((s, i) => {
    const x = edge + (s.from / facts.total) * wide,
      w = ((s.to - s.from) / facts.total) * wide - (i === facts.stints.length - 1 ? 0 : 4);
    c.save();
    c.beginPath();
    c.roundRect(x, top, w, tall, 6);
    c.clip();
    c.fillStyle = NIGHT;
    c.fillRect(x, top, w, tall);
    c.globalAlpha = 0.24;
    c.fillStyle = s.colour;
    c.fillRect(x, top, w, tall);
    c.globalAlpha = 1;
    c.fillRect(x, top + tall - 6, w, 6);
    c.restore();
    if (w > 110) text(c, s.name, x + 18, top + 39, 26, { most: w - 30 });
  });
  for (const e of facts.events) {
    c.fillStyle = "#f0c02c";
    c.fillRect(edge + ((e.lap - 1) / facts.total) * wide, top - 12, (e.laps / facts.total) * wide, 5);
  }
  c.fillStyle = "#fff";
  c.fillRect(edge + Math.min(1, lap / facts.total) * wide - 1.5, top - 8, 3, tall + 16);
  text(c, "Undercut", edge, SIZE - 32, 28);
  text(c, facts.address, SIZE - edge, SIZE - 32, 23, { weight: 400, colour: QUIET, align: "right" });
}
