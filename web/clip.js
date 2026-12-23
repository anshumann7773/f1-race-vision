// Films what is on the circuit right now as a square video that can be posted anywhere.
const SIZE = 1080, SECONDS = 10;
const KINDS = [["video/mp4;codecs=avc1.640028", "mp4"], ["video/mp4", "mp4"], ["video/webm;codecs=vp9", "webm"], ["video/webm", "webm"]];
const kind = () => typeof MediaRecorder === "undefined" ? null : KINDS.find(([type]) => MediaRecorder.isTypeSupported(type));
export const canFilm = () => !!kind() && !!HTMLCanvasElement.prototype.captureStream;

// facts: what the picture says. Every frame, call the returned function right after the circuit was
// drawn, with the part of the canvas to show and the labels on it.
export function film(source, facts, done) {
  const canvas = document.createElement("canvas"), c = canvas.getContext("2d"), [type, ending] = kind();
  canvas.width = canvas.height = SIZE;
  const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 12e6 }), parts = [];
  recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
  recorder.onstop = () => done(new Blob(parts, { type: type.split(";")[0] }), ending);
  let start = null;
  return (now, view, labels, lap) => {
    if (start === null) { start = now; draw(c, source, facts, view, labels, lap); recorder.start(500); return true; }
    draw(c, source, facts, view, labels, lap);
    if (now - start < SECONDS * 1000) return true;
    if (recorder.state === "recording") recorder.stop();
    return false;
  };
}

function text(c, words, x, y, size, { colour = "#fff", weight = 850, italic = true, narrow = true, align = "left", most = 1e9 } = {}) {
  c.textAlign = align; c.fillStyle = colour;
  do c.font = `${italic ? "italic " : ""}${weight} ${narrow ? "condensed " : ""}${size}px Mona`; while (c.measureText(words).width > most && (size -= 2) > 14);
  c.fillText(words, x, y);
  return c.measureText(words).width;
}

function draw(c, source, facts, view, labels, lap) {
  const { floor, on } = facts, deck = 330, high = SIZE - deck;
  c.fillStyle = floor; c.fillRect(0, 0, SIZE, SIZE);
  // The circuit, as large as it fits below the headline.
  const ratio = source.width / source.clientWidth, k = Math.min(SIZE / view.w, (high - 150) / view.h);
  const x0 = (SIZE - view.w * k) / 2 - view.x * k, y0 = 150 + (high - 150 - view.h * k) / 2 - view.y * k;
  c.save(); c.beginPath(); c.rect(0, 0, SIZE, high); c.clip();
  c.drawImage(source, 0, 0, source.width, source.height, x0, y0, (source.width / ratio) * k, (source.height / ratio) * k);
  for (const l of labels) {
    const size = l.me ? 34 : 26;
    c.font = `italic 800 semi-condensed ${size}px Mona`;
    const w = c.measureText(l.text).width + 18, x = x0 + l.x * k - w / 2, y = y0 + l.y * k - size - 10;
    c.fillStyle = l.me ? "#fff" : "#000"; c.beginPath(); c.roundRect(x, y, w, size + 10, 6); c.fill();
    c.fillStyle = l.me ? "#000" : "#fff"; c.textAlign = "left"; c.fillText(l.text, x + 9, y + size * 0.98);
  }
  c.restore();
  text(c, facts.title, 48, 112, 104, { colour: on, most: SIZE - 96 });
  // The deck: the chance, the strategy and where the race is.
  c.fillStyle = "#000"; c.fillRect(0, high, SIZE, deck);
  const wide = text(c, facts.chance, 44, high + 152, 176);
  text(c, facts.words, 44 + wide + 30, high + 92, 34, { italic: false, narrow: false, weight: 650, most: SIZE - wide - 120 });
  text(c, facts.compare, 44 + wide + 30, high + 138, 30, { italic: false, narrow: false, weight: 450, colour: "#a6a9af", most: SIZE - wide - 120 });
  const left = 48, bar = SIZE - 96, top = high + 188;
  facts.stints.forEach((s, i) => {
    const x = left + (s.from / facts.total) * bar, w = ((s.to - s.from) / facts.total) * bar - (i === facts.stints.length - 1 ? 0 : 5);
    c.fillStyle = s.colour; c.beginPath(); c.roundRect(x, top, w, 58, 8); c.fill();
    if (w > 110) text(c, s.name, x + 18, top + 39, 28, { colour: "#000", italic: false, narrow: false, weight: 800, most: w - 30 });
  });
  for (const e of facts.events) { c.fillStyle = "#ffc800"; c.fillRect(left + ((e.lap - 1) / facts.total) * bar, top - 14, (e.laps / facts.total) * bar, 8); }
  const at = left + Math.min(1, lap / facts.total) * bar;
  c.fillStyle = "#000"; c.fillRect(at - 6, top - 10, 12, 78); c.fillStyle = "#fff"; c.fillRect(at - 3, top - 10, 6, 78);
  text(c, "Undercut", 48, SIZE - 28, 42);
  text(c, facts.address, SIZE - 48, SIZE - 30, 24, { italic: false, narrow: false, weight: 500, colour: "#a6a9af", align: "right" });
}
