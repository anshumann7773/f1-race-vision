// The undercut in slow motion: two cars, one stop each. The seconds come from the tyre model of the chosen circuit.
import { tyreLoss } from "./sim.js";

const $ = (id) => document.getElementById(id),
  clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)),
  soft = (t) => t * t * (3 - 2 * t);
const AGE = 18,
  LEAD = 1.4,
  LAP = 1.7,
  AFTER = 2.2; // laps on the old tyres; seconds of film before, for each lap, and after
const WHEELS = [
  [166, 231, 88],
  [1026.5, 234, 88],
]; // where the wheels are in the pictures
const picture = (n) => Object.assign(new Image(), { src: `img/car_${n}.webp` });
const calm = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// How far you are behind after each lap. Lap 0 ends with your stop, lap `wait` with theirs.
export function gaps(race, start, wait) {
  const lost = (tyre, age) => (race.base / 100) * tyreLoss(race.tyres[tyre], age),
    stop = race.pit.green,
    out = [];
  let gap = start;
  for (let lap = 0; lap <= wait + 1; lap++) {
    if (lap) gap += lost("HARD", lap) - (lap <= wait ? lost("MEDIUM", AGE + lap) : lost("HARD", lap - wait));
    const before = gap;
    if (lap === 0) gap += stop;
    if (lap === wait) gap -= stop;
    out.push([before, gap]);
  }
  return { out, stop, end: out[wait][1], gain: lost("MEDIUM", AGE + 1) - lost("HARD", 1) };
}

export class Trick {
  constructor() {
    this.canvas = $("trick-canvas");
    this.x = this.canvas.getContext("2d");
    this.cars = Object.fromEntries(["you_medium", "you_hard", "them_medium", "them_hard"].map((n) => [n, picture(n)]));
    this.time = 0;
    this.roll = 0;
    this.focus = 0;
    this.lines = Array.from({ length: 46 }, (_, i) => ({
      x: Math.random(),
      y: (i * 0.618) % 1,
      l: 0.05 + 0.2 * Math.random(),
    }));
    for (const id of ["trick-gap", "trick-wait"])
      $(id).addEventListener("input", () => {
        this.set();
        this.play();
      });
    $("trick-play").addEventListener("click", () => this.play());
    new IntersectionObserver(
      ([e]) => {
        this.seen = e.intersectionRatio > 0.35;
        if (this.seen && !this.once && this.race) {
          this.once = true;
          this.play();
        } else if (this.seen) this.go();
      },
      { threshold: [0, 0.36, 0.7] },
    ).observe(this.canvas);
    new ResizeObserver(() => this.draw()).observe(this.canvas);
    Object.values(this.cars).forEach((i) => (i.onload = () => this.draw()));
  }
  know(site) {
    this.race = site.race;
    this.place = site.place;
    this.set();
    this.time = 0;
    this.once = false;
    this.draw();
  }
  set() {
    this.start = +$("trick-gap").value;
    this.wait = +$("trick-wait").value;
    $("trick-gap-says").textContent = `${this.start.toFixed(1)} seconds`;
    $("trick-wait-says").textContent = `${this.wait} ${this.wait === 1 ? "lap" : "laps"} later`;
    if (this.race) {
      this.sum = gaps(this.race, this.start, this.wait);
      this.full = LEAD + LAP * (this.wait + 1) + AFTER;
    }
  }
  play() {
    if (!this.race) return;
    this.time = calm ? this.full : 0;
    this.running = true;
    this.go();
  }
  go() {
    if (this.moving || !this.seen) return;
    this.moving = true;
    let last = performance.now();
    const f = (now) => {
      if (!this.seen || document.hidden) return (this.moving = false);
      const dt = clamp((now - last) / 1000, 0, 0.05);
      last = now;
      if (this.running) this.time = Math.min(this.full, this.time + dt);
      if (!calm) this.roll += dt;
      this.draw(dt);
      if (calm) return (this.moving = false);
      requestAnimationFrame(f);
    };
    requestAnimationFrame(f);
  }

  // The gap at one moment, and what each car is doing
  now() {
    const { out } = this.sum,
      t = (this.time - LEAD) / LAP,
      k = Math.floor(t),
      wait = this.wait;
    if (t < 0) return { gap: this.start, you: "medium", them: "medium", phase: 0 };
    if (k > wait) return { gap: out[wait][1], you: "hard", them: "hard", phase: 4 };
    const q = t - k,
      pit = 0.42,
      [before, after] = out[k],
      next = k === wait ? after : out[k + 1][0],
      gap = q < pit ? before + (after - before) * soft(q / pit) : after + (next - after) * ((q - pit) / (1 - pit)),
      inPit = q < pit;
    return {
      gap,
      you: k > 0 || q > pit / 2 ? "hard" : "medium",
      them: k > wait - 1 && (k > wait || q > pit / 2) ? "hard" : "medium",
      phase: k === 0 && inPit ? 1 : k === wait && inPit ? 3 : k === wait ? 4 : 2,
      youStop: k === 0 && inPit,
      themStop: k === wait && inPit,
    };
  }

  draw(dt = 0.016) {
    const c = this.canvas,
      r = Math.min(2, devicePixelRatio || 1),
      W = c.clientWidth,
      H = c.clientHeight;
    if (!W || !this.sum) return;
    if (c.width !== Math.round(W * r) || c.height !== Math.round(H * r)) {
      c.width = Math.round(W * r);
      c.height = Math.round(H * r);
    }
    const x = this.x,
      s = this.now(),
      length = Math.min(W * 0.36, 620),
      high = length / 4,
      second = Math.min(W * 0.2, 300),
      road = H * 0.7;
    x.setTransform(r, 0, 0, r, 0, 0);
    x.fillStyle = "#08090b";
    x.fillRect(0, 0, W, H);
    // The picture follows both cars while they are close, and the one on the road while the other is in the pits.
    // A car's length is added to the gap, so that one never drives into the other.
    const apart = (gap) =>
        Math.sign(gap) * ((length * 0.98 * soft(Math.min(1, Math.abs(gap) / 0.5))) / second + Math.abs(gap) * 0.3),
      wide = apart(s.gap);
    const far = clamp((Math.abs(s.gap) - 3) / 4),
      want = (-wide / 2) * (1 - far) - (wide > 0 ? 0 : wide * far);
    this.focus += (want - this.focus) * (dt > 0.1 ? 1 : 1 - Math.exp(-6 * dt));
    if (calm) this.focus = want;
    const light = x.createLinearGradient(0, road - 6, 0, H);
    light.addColorStop(0, "#1d1f23");
    light.addColorStop(1, "#08090b");
    x.fillStyle = light;
    x.fillRect(0, road - 6, W, H - road + 6);
    x.lineCap = "round";
    for (const l of this.lines) {
      const near = l.y ** 1.5,
        speed = 0.75 + 1.5 * near,
        q = ((((l.x - this.roll * speed) % 1.5) + 1.5) % 1.5) - 0.25;
      x.strokeStyle = `rgb(200 214 232 / ${0.05 + 0.1 * near})`;
      x.lineWidth = 0.8 + 1.4 * near;
      const y = road + 4 + near * (H - road - 8);
      x.beginPath();
      x.moveTo(q * W, y);
      x.lineTo((q + l.l * (0.4 + near)) * W, y);
      x.stroke();
    }
    const place = (at) => W * 0.5 + (-at - this.focus) * second,
      them = place(0),
      you = place(wide);
    // Slow, stirred air behind the leader
    const lead = s.gap >= 0 ? them : you;
    for (let i = 0; i < 60; i++) {
      const a = (i * 0.618 + this.roll * 0.8) % 1,
        px = lead - length * 0.46 - a * second * 3.2,
        py = road - high * (0.12 + 0.75 * ((i * 0.381) % 1)) + Math.sin(this.roll * 9 + i * 2.1) * 5;
      x.strokeStyle = `rgb(${a < 0.4 ? "255 122 42" : "111 155 255"} / ${0.3 * (1 - a)})`;
      x.lineWidth = 1.3;
      x.beginPath();
      x.moveTo(px, py);
      x.lineTo(px + 16 + 30 * ((i * 0.27) % 1), py + Math.cos(this.roll * 9 + i) * 3);
      x.stroke();
    }
    const first = s.gap >= 0 ? ["you", "them"] : ["them", "you"];
    for (const who of first)
      this.car(who === "you" ? you : them, road, length, `${who}_${s[who]}`, who === "you" ? s.youStop : s.themStop);
    // Names and the distance between the cars
    x.font = "600 15px Mona";
    x.textAlign = "center";
    const name = (at, text, stop) => {
      const px = clamp(at, 60, W - 60),
        y = road - high - 20;
      x.fillStyle = stop ? "#ffb27a" : "#eceae6";
      x.fillText(stop ? `${text}, in the pits` : text, px, y);
      return px;
    };
    const a = name(you, "You", s.youStop),
      b = name(them, "Rival", s.themStop),
      top = road - high - 58,
      mid = (a + b) / 2;
    x.strokeStyle = "#55585e";
    x.lineWidth = 1;
    x.beginPath();
    x.moveTo(Math.min(a, b), top + 14);
    x.lineTo(Math.min(a, b), top + 4);
    x.lineTo(Math.max(a, b), top + 4);
    x.lineTo(Math.max(a, b), top + 14);
    x.stroke();
    x.font = `540 ${Math.round(clamp(W * 0.032, 24, 44))}px Mona`;
    x.fontStretch = "expanded";
    x.fillStyle = s.gap < 0 ? "#fff" : "#c9c8c5";
    x.fillText(`${Math.abs(s.gap).toFixed(1)} s`, clamp(mid, 80, W - 80), top - 10);
    x.fontStretch = "normal";
    if (s.phase !== this.said || this.saidFor !== this.sum) {
      this.said = s.phase;
      this.saidFor = this.sum;
      this.says(s.phase);
    }
    $("trick-line").style.setProperty("--v", this.time / this.full);
  }
  car(cx, road, length, name, stopping) {
    const x = this.x,
      i = this.cars[name],
      k = length / 1320,
      h = 330 * k;
    if (!i.complete || !i.naturalWidth || cx < -length || cx > this.canvas.clientWidth + length) return;
    const left = cx - length / 2,
      top = road - 321 * k,
      turn = this.roll * (stopping ? 4 : 17);
    const one = () => {
      x.drawImage(i, left, top, length, h);
      for (const [wx, wy, wr] of WHEELS) {
        x.save();
        x.beginPath();
        x.arc(left + wx * k, top + wy * k, wr * k, 0, 7);
        x.clip();
        x.translate(left + wx * k, top + wy * k);
        x.rotate(turn);
        x.drawImage(i, -wx * k, -wy * k, length, h);
        x.restore();
      }
    };
    // The reflection is drawn aside first, so that it can fade out downwards.
    const m = (this.mirror ??= document.createElement("canvas")),
      y = m.getContext("2d"),
      r = Math.min(2, devicePixelRatio || 1),
      w = Math.ceil(length * r),
      g = Math.ceil(h * r);
    if (m.width !== w || m.height !== g) {
      m.width = w;
      m.height = g;
    }
    y.clearRect(0, 0, w, g);
    y.save();
    y.translate(0, 321 * k * r);
    y.scale(1, -1);
    y.drawImage(i, 0, 0, w, g);
    y.restore();
    y.globalCompositeOperation = "destination-in";
    const fade = y.createLinearGradient(0, 0, 0, g * 0.75);
    fade.addColorStop(0, "rgb(0 0 0 / .30)");
    fade.addColorStop(1, "transparent");
    y.fillStyle = fade;
    y.fillRect(0, 0, w, g);
    y.globalCompositeOperation = "source-over";
    x.drawImage(m, left, road - 1, length, h);
    one();
  }
  says(phase) {
    const { end, stop, gain } = this.sum,
      won = end < 0;
    $("trick-says").textContent = [
      `You are stuck, ${this.start.toFixed(1)} seconds behind. In the dirty air you can’t get past.`,
      `You stop first. In ${this.place}, new tyres cost ${stop.toFixed(0)} seconds.`,
      `Now you gain about ${gain.toFixed(1)} seconds in every lap. They are still on old tyres.`,
      "They answer, and lose the same time in the pits.",
      won
        ? `They come out ${Math.abs(end).toFixed(1)} seconds behind you. You passed them without overtaking.`
        : `They come out ${end.toFixed(1)} seconds ahead. ${this.wait > 2 ? "You were too far back." : "They answered too soon."}`,
    ][phase];
    $("trick-says").classList.toggle("won", phase === 4 && won);
  }
}
