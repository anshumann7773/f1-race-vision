// The camera's two networks, run beside the page. The same steps as vision/detect.py.
import { Tracker, separate, vote, within } from "./follow.js";

const ORT = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";
const SIDE = 640,
  CROP = 256;
let ort, detector, features, heads, tracker, ready;

const say = (text, part) => postMessage({ kind: "loading", text, part });

// Models are kept by the browser, so they are loaded only once.
async function fetchModel(url, name) {
  const store = await caches.open("undercut-models").catch(() => null);
  let answer = await store?.match(url);
  if (!answer) {
    answer = await fetch(url);
    if (!answer.ok) throw new Error(`${name} could not be loaded (${answer.status})`);
    const total = +answer.headers.get("content-length"),
      parts = [];
    let done = 0;
    for (const reader = answer.body.getReader(); ;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      parts.push(value);
      done += value.length;
      say(`Loading ${name}`, total ? done / total : null);
    }
    answer = new Response(new Blob(parts));
    await store?.put(url, answer.clone()).catch(() => {});
  }
  return new Uint8Array(await answer.arrayBuffer());
}

async function start() {
  const config = await (await fetch("models/camera.json")).json();
  const gpu = await navigator.gpu?.requestAdapter().catch(() => null);
  say("Loading the engine", null);
  ort = await import(ORT + (gpu ? "ort.webgpu.min.mjs" : "ort.wasm.min.mjs"));
  ort.env.wasm.wasmPaths = ORT;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency) : 1;
  const options = { executionProviders: gpu ? ["webgpu", "wasm"] : ["wasm"] };
  const open = async (url, name) => ort.InferenceSession.create(await fetchModel(url, name), options);
  detector = await open(config.detector, "the car finder");
  features = await open(config.features, "the team recogniser");
  heads = config.heads;
  for (const head of [heads.team, ...Object.values(heads.drivers)]) head.w = numbers(head.w);
  say("", 1);
  return gpu ? "graphics card" : "processor";
}

function numbers(text) {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  return new Float32Array(bytes.buffer);
}

const canvas = new OffscreenCanvas(SIDE, SIDE),
  pen = canvas.getContext("2d", { willReadFrequently: true });

function pixels(image, box, w, h, normal) {
  pen.imageSmoothingQuality = "medium";
  pen.drawImage(image, ...box, 0, 0, w, h);
  const { data } = pen.getImageData(0, 0, w, h),
    n = w * h,
    out = new Float32Array(3 * n);
  for (let c = 0; c < 3; c++)
    for (let i = 0; i < n; i++) {
      const v = data[4 * i + c] / 255;
      out[c * n + i] = normal ? 2 * v - 1 : v;
    }
  return new ort.Tensor("float32", out, [1, 3, h, w]);
}

async function detect(image, least = 0.15) {
  const { logits, pred_boxes: found } = await detector.run({
    pixel_values: pixels(image, [0, 0, image.width, image.height], SIDE, SIDE),
  });
  const [, rows, classes] = logits.dims,
    cars = [];
  for (let i = 0; i < rows; i++) {
    // Class 2 is a car, class 3 a motorcycle. Open wheels look like either.
    const score =
      1 /
      (1 +
        Math.exp(
          -(classes > 3
            ? Math.max(logits.data[i * classes + 2], logits.data[i * classes + 3])
            : logits.data[i * classes]),
        ));
    if (score <= least) continue;
    const [x, y, w, h] = found.data.subarray(4 * i, 4 * i + 4),
      fit = (v, size) => Math.min(1, Math.max(0, v)) * size;
    cars.push({
      score,
      box: [
        fit(x - w / 2, image.width),
        fit(y - h / 2, image.height),
        fit(x + w / 2, image.width),
        fit(y + h / 2, image.height),
      ],
    });
  }
  cars.sort((a, b) => b.score - a.score);
  return separate(cars);
}

const softmax = (a) => {
  const top = Math.max(...a),
    e = a.map((v) => Math.exp(v - top)),
    s = e.reduce((x, y) => x + y);
  return e.map((v) => v / s);
};
const apply = (head, v) =>
  softmax(
    head.b.map((b, k) => {
      let s = b;
      for (let i = 0; i < v.length; i++) s += head.w[k * v.length + i] * v[i];
      return s;
    }),
  );

async function recognise(image, [x1, y1, x2, y2]) {
  const dx = 0.04 * (x2 - x1),
    dy = 0.04 * (y2 - y1);
  const left = Math.max(0, x1 - dx),
    top = Math.max(0, y1 - dy);
  const box = [left, top, Math.min(image.width, x2 + dx) - left, Math.min(image.height, y2 + dy) - top];
  const { pooler_output: out } = await features.run({ pixel_values: pixels(image, box, CROP, CROP, true) });
  const v = Float32Array.from(out.data);
  const length = Math.hypot(...v);
  for (let i = 0; i < v.length; i++) v[i] /= length;
  return {
    team: apply(heads.team, v),
    drivers: Object.fromEntries(Object.entries(heads.drivers).map(([team, head]) => [team, apply(head, v)])),
  };
}

function named(car, team, drivers) {
  const best = team.indexOf(Math.max(...team)),
    name = heads.team.names[best];
  const head = heads.drivers[name];
  return {
    ...car,
    team: name,
    sure: team[best],
    drivers: head ? Object.fromEntries(head.names.map((n, i) => [n, drivers[name][i]])) : {},
  };
}

async function photo(image) {
  const cars = [];
  for (const car of (await detect(image)).filter((c) => c.score > 0.25).slice(0, 24)) {
    const seen = await recognise(image, car.box);
    cars.push(named(car, seen.team, seen.drivers));
  }
  // Half of a car is sometimes found once more. Of two boxes of one team that share most of the smaller, the larger stays.
  const size = ({ box: [a, b, c, d] }) => (c - a) * (d - b);
  return cars.filter(
    (c) =>
      c.team !== "other" &&
      !cars.some((o) => o !== c && o.team === c.team && size(o) > size(c) && within(o.box, c.box) > 0.6),
  );
}

async function film(image) {
  tracker ||= new Tracker({ sure: 0.45 });
  const found = await detect(image);
  const cars = tracker
    .update(
      found.map((c) => c.box),
      found.map((c) => c.score),
    )
    .map(([t]) => t);
  // Only the cars that were looked at least often are named again, to keep the pace.
  for (const t of [...cars].sort((a, b) => (a.looks || 0) - (b.looks || 0)).slice(0, 2)) {
    if (t.looks > 25) continue;
    const seen = await recognise(image, t.box),
      votes = { votes: t.votes };
    t.chances = vote(votes, seen.team);
    t.votes = votes.votes;
    t.looks = (t.looks || 0) + 1;
    t.cues ||= {};
    for (const [team, chance] of Object.entries(seen.drivers)) {
      const c = (t.cues[team] ||= { votes: null });
      c.now = vote(c, chance);
    }
  }
  return cars
    .filter((t) => t.chances)
    .map((t) => ({
      id: t.id,
      ...named(
        { box: t.box, score: t.score },
        t.chances,
        Object.fromEntries(Object.entries(t.cues).map(([k, c]) => [k, c.now])),
      ),
    }))
    .filter((c) => c.team !== "other");
}

let queue = Promise.resolve();
onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      if (data.kind === "restart") {
        tracker = null;
        return;
      }
      const engine = await (ready ||= start());
      const begun = performance.now(),
        cars = await (data.kind === "photo" ? photo : film)(data.image);
      postMessage({
        kind: "seen",
        id: data.id,
        time: data.time,
        cars,
        took: performance.now() - begun,
        engine,
        size: [data.image.width, data.image.height],
      });
    } catch (error) {
      if (!detector || !features) ready = null; // the next picture tries again
      postMessage({ kind: "failed", id: data.id, text: String(error.message || error) });
    } finally {
      data.image?.close();
    }
  });
};
