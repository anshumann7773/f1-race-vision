// Draws the circuit from its outline and the cars on it.
const TAU = Math.PI * 2;

export class Track {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.ground = document.createElement("canvas"); // everything that does not move
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  setOutline(points) {
    this.raw = points;
    this.resize();
  }

  setFree(free) {
    this.free = free;
    this.resize();
  }

  // The circuit goes into the space that the page leaves free.
  resize() {
    if (!this.raw) return;
    const box = this.canvas.getBoundingClientRect(),
      scale = Math.min(2, devicePixelRatio || 1),
      free = this.free || { x: 40, y: 90, w: box.width - 80, h: box.height - 130 };
    this.canvas.width = this.ground.width = box.width * scale;
    this.canvas.height = this.ground.height = box.height * scale;
    const turned = this.turn(free.w / Math.max(free.h, 1));
    const xs = turned.map((p) => p[0]),
      ys = turned.map((p) => p[1]);
    const w = Math.max(...xs) - Math.min(...xs),
      h = Math.max(...ys) - Math.min(...ys);
    const k = Math.min(free.w / w, free.h / h);
    const dx = free.x + (free.w - w * k) / 2 - Math.min(...xs) * k,
      dy = free.y + (free.h - h * k) / 2 - Math.min(...ys) * k;
    this.points = turned.map(([x, y]) => [x * k + dx, y * k + dy]);
    this.scale = scale;
    this.road = Math.max(11, Math.min(20, k * 24));
    this.drawGround();
  }

  // Turns the circuit so that it fills the space best.
  turn(ratio) {
    let best = null;
    for (let a = 0; a < 180; a += 6) {
      const c = Math.cos((a * Math.PI) / 180),
        s = Math.sin((a * Math.PI) / 180);
      const p = this.raw.map(([x, y]) => [x * c - y * s, x * s + y * c]);
      const xs = p.map((q) => q[0]),
        ys = p.map((q) => q[1]);
      const k = Math.min(ratio / (Math.max(...xs) - Math.min(...xs)), 1 / (Math.max(...ys) - Math.min(...ys)));
      if (!best || k > best.k) best = { k, p };
    }
    return best.p;
  }

  at(progress) {
    const n = this.points.length,
      f = (((progress % 1) + 1) % 1) * n,
      i = Math.floor(f) % n,
      t = f - Math.floor(f);
    const a = this.points[i],
      b = this.points[(i + 1) % n],
      c = this.points[(i + 2) % n],
      z = this.points[(i + n - 1) % n];
    const mix = (k) =>
      0.5 *
      (2 * a[k] +
        (b[k] - z[k]) * t +
        (2 * z[k] - 5 * a[k] + 4 * b[k] - c[k]) * t * t +
        (3 * a[k] - z[k] - 3 * b[k] + c[k]) * t ** 3);
    return [mix(0), mix(1), Math.atan2(b[1] - a[1], b[0] - a[0])];
  }

  line(ctx, from = 0, to = 1, offset = 0) {
    const steps = Math.max(2, Math.ceil((to - from) * 900));
    ctx.beginPath();
    for (let s = 0; s <= steps; s++) {
      const [x, y, a] = this.at(from + ((to - from) * s) / steps);
      ctx.lineTo(x - Math.sin(a) * offset, y + Math.cos(a) * offset);
    }
  }

  // How sharply the road turns at each point; the sign says to which side.
  bends() {
    const n = this.points.length;
    const heading = this.points.map((_, i) => {
      const a = this.points[(i + n - 2) % n],
        b = this.points[(i + 2) % n];
      return Math.atan2(b[1] - a[1], b[0] - a[0]);
    });
    return heading.map((h, i) => {
      let d = heading[(i + 3) % n] - heading[(i + n - 3) % n];
      d = Math.atan2(Math.sin(d), Math.cos(d));
      const a = this.points[(i + n - 3) % n],
        b = this.points[(i + 3) % n];
      return (d / Math.max(4, Math.hypot(b[0] - a[0], b[1] - a[1]))) * this.road;
    });
  }

  drawGround() {
    const ctx = this.ground.getContext("2d"),
      n = this.points.length,
      road = this.road;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.clearRect(0, 0, this.ground.width, this.ground.height);
    ctx.lineJoin = "round";
    const bend = this.bends(),
      corners = [];
    for (let i = 0; i < n; i++) {
      if (Math.abs(bend[i]) < 0.16) continue;
      const last = corners[corners.length - 1];
      if (last && i - last.to <= 2 && Math.sign(bend[i]) === last.side) last.to = i;
      else corners.push({ from: i, to: i, side: Math.sign(bend[i]) });
    }
    ctx.lineCap = "butt";
    this.line(ctx);
    ctx.closePath();
    ctx.strokeStyle = "#e9ecee";
    ctx.lineWidth = road + 3;
    ctx.stroke();
    this.line(ctx);
    ctx.closePath();
    ctx.strokeStyle = "#000";
    ctx.lineWidth = road;
    ctx.stroke();
    // Kerbs on the inside and at the exit.
    for (const c of corners) {
      for (const [from, to, side] of [
        [c.from, c.to + 1, 1],
        [c.to + 1, c.to + 5, -1],
      ]) {
        this.line(ctx, from / n, to / n, c.side * side * (road / 2 + 1.5));
        ctx.lineWidth = Math.max(3, road * 0.24);
        ctx.strokeStyle = "#f4f4f0";
        ctx.stroke();
        ctx.setLineDash([road * 0.4, road * 0.4]);
        ctx.strokeStyle = "#d4202a";
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    // The start line, chequered.
    const [x, y, a] = this.at(0),
      q = road / 5;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    for (let r = 0; r < 5; r++)
      for (let k = 0; k < 2; k++) {
        ctx.fillStyle = (r + k) % 2 ? "#000" : "#fff";
        ctx.fillRect(k * q - q, r * q - road / 2, q, q);
      }
    ctx.restore();
  }

  // cars: [{progress, colour, label, me, pit}], the first car last so that it lies on top.
  draw(cars) {
    if (!this.points) return;
    const { ctx } = this,
      size = this.road;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this.ground, 0, 0);
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    for (const car of cars) {
      const [x, y, a] = this.at(car.progress);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a);
      this.car(ctx, size * (car.me ? 1.65 : 1.25), car.colour, car.me);
      ctx.restore();
    }
    ctx.font = `600 13px Mona`;
    ctx.textBaseline = "middle";
    for (const car of cars) {
      if (!car.label) continue;
      const [x, y, a] = this.at(car.progress);
      const side = Math.cos(a) > 0 ? -1 : 1,
        lx = x + Math.sin(a) * -side * size * 1.5,
        ly = y + Math.cos(a) * side * size * 1.5;
      const w = ctx.measureText(car.label).width + 12;
      ctx.fillStyle = car.me ? "#fff" : "#000";
      ctx.beginPath();
      ctx.roundRect(lx - w / 2, ly - 10, w, 20, 3);
      ctx.fill();
      ctx.fillStyle = car.me ? "#000" : "#fff";
      ctx.textAlign = "center";
      ctx.fillText(car.label, lx, ly + 1);
    }
  }

  // A Formula 1 car from above: wings, four open wheels, a narrow body.
  car(ctx, length, colour, me) {
    const u = length / 10;
    if (me) {
      ctx.beginPath();
      ctx.arc(0, 0, length * 0.82, 0, TAU);
      ctx.fillStyle = "rgba(242,244,245,.24)";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#fff";
      ctx.stroke();
    }
    ctx.fillStyle = "#0b0d0f";
    for (const [wx, wy] of [
      [-3.9, -2.7],
      [-3.9, 1.1],
      [2, -2.6],
      [2, 1.2],
    ])
      ctx.fillRect(wx * u, wy * u, 2.1 * u, 1.5 * u);
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.moveTo(5 * u, -0.45 * u);
    ctx.lineTo(1.4 * u, -0.9 * u);
    ctx.lineTo(-0.4 * u, -1.75 * u);
    ctx.lineTo(-3 * u, -1.2 * u);
    ctx.lineTo(-4.6 * u, -0.5 * u);
    ctx.lineTo(-4.6 * u, 0.5 * u);
    ctx.lineTo(-3 * u, 1.2 * u);
    ctx.lineTo(-0.4 * u, 1.75 * u);
    ctx.lineTo(1.4 * u, 0.9 * u);
    ctx.lineTo(5 * u, 0.45 * u);
    ctx.fill();
    ctx.fillRect(4.2 * u, -2.3 * u, 1.1 * u, 4.6 * u);
    ctx.fillRect(-5.3 * u, -1.9 * u, 1.1 * u, 3.8 * u);
    ctx.fillStyle = "#0b0d0f";
    ctx.beginPath();
    ctx.ellipse(0.5 * u, 0, 0.9 * u, 0.5 * u, 0, 0, TAU);
    ctx.fill();
  }
}
