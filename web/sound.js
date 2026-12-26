// The sound of a V6, made on the spot from three saw waves and some noise. Nothing is recorded.
const SPEEDS = [0, 88, 128, 164, 200, 236, 272, 306, 360]; // km/h at which each of the eight gears ends
export function gearOf(speed) {
  let g = 1;
  while (g < 8 && speed > SPEEDS[g]) g++;
  const top = SPEEDS[g],
    low = SPEEDS[g - 1] * 0.72;
  return { gear: g, rpm: 6200 + 5600 * Math.min(1, Math.max(0, (speed - low) / (top - low))) };
}

export class Engine {
  constructor() {
    this.on = false;
  }
  build() {
    const a = (this.audio = new AudioContext()),
      out = (this.out = a.createGain()),
      low = (this.low = a.createBiquadFilter()),
      bend = a.createWaveShaper(),
      curve = new Float32Array(257);
    for (let i = 0; i < 257; i++) curve[i] = Math.tanh(((i - 128) / 128) * 2.4);
    bend.curve = curve;
    low.type = "lowpass";
    low.Q.value = 0.9;
    out.gain.value = 0;
    this.waves = [
      [0.5, 0.34],
      [1, 0.42],
      [1.5, 0.2],
      [2.01, 0.12],
    ].map(([k, v]) => {
      const o = a.createOscillator(),
        g = a.createGain();
      o.type = "sawtooth";
      g.gain.value = v;
      o.connect(g).connect(bend);
      o.start();
      return { o, k };
    });
    const noise = a.createBufferSource(),
      b = a.createBuffer(1, a.sampleRate * 2, a.sampleRate),
      d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noise.buffer = b;
    noise.loop = true;
    const band = (this.band = a.createBiquadFilter()),
      wind = (this.wind = a.createGain());
    band.type = "bandpass";
    band.Q.value = 0.8;
    wind.gain.value = 0;
    noise.connect(band).connect(wind).connect(out);
    noise.start();
    bend.connect(low).connect(out);
    out.connect(a.destination);
  }
  toggle() {
    this.on = !this.on;
    if (this.on && !this.audio) this.build();
    if (this.on) this.audio.resume();
    else this.audio?.suspend();
    return this.on;
  }
  // Speed in km/h; push says whether the driver is on the throttle, from 0 to 1.
  set(speed, push) {
    if (!this.on) return;
    const t = this.audio.currentTime,
      { gear, rpm } = gearOf(speed),
      f = (rpm / 60) * 3,
      loud = speed < 2 ? 0 : 0.035 + 0.085 * push,
      shift = gear !== this.gear;
    this.gear = gear;
    for (const { o, k } of this.waves) o.frequency.setTargetAtTime(f * k, t, shift ? 0.012 : 0.03);
    this.low.frequency.setTargetAtTime(700 + 5200 * push + 0.12 * rpm, t, 0.05);
    this.out.gain.setTargetAtTime(loud, t, shift ? 0.01 : 0.06);
    this.band.frequency.setTargetAtTime(500 + speed * 9, t, 0.1);
    this.wind.gain.setTargetAtTime((speed / 330) ** 2 * 1.1, t, 0.1);
  }
}
