// The camera page: pictures come in, cars with names come out, and the order they pass in goes to
// the predictions.
import { Standings, TimingLine } from "./follow.js";

const $ = (id) => document.getElementById(id);
const HEIR = { sauber: "audi", alphatauri: "rb", alfa: "sauber" }; // teams that changed their name
const state = {
  app: null,
  worker: null,
  busy: false,
  cars: [],
  size: [16, 9],
  line: [
    [0.5, 0.12],
    [0.5, 0.92],
  ],
  source: null,
  id: 0,
  id2: 0,
};

export function setupCamera(tools) {
  state.tools = tools;
  $("use-camera").onclick = useCamera;
  $("open-file").onchange = (e) => {
    const file = e.target.files[0];
    if (file) openFile(file);
    e.target.value = "";
  };
  $("film-pause").onclick = () => halt(!state.halted);
  $("at-lap").oninput = showChances;
  $("ask").onsubmit = (e) => {
    e.preventDefault();
    ask($("question").value.trim() || $("question").placeholder);
  };
  $("read-numbers").onclick = readNumbers;
  setupLine();
  setupDrop();
  new ResizeObserver(draw).observe($("view"));
  // Without trained layers there is nothing to show (they come from vision/learn.py).
  fetch("models/camera.json", { method: "HEAD" }).then((a) => {
    $("camera").hidden = $("credits").hidden = !a.ok;
    document.querySelector('nav a[href="#camera"]').hidden = !a.ok;
  });
  fetch("samples/samples.json")
    .then((a) => a.json())
    .then(showSamples)
    .catch(() => {});
}

// Called when another race is chosen: other drivers, other chances.
export function raceChanged() {
  resetTiming();
  showCars();
}

function showSamples(samples) {
  $("samples").replaceChildren(
    ...samples.map((s) => {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-pressed", "false");
      button.innerHTML = `<img src="samples/small/${s.file}" alt="${s.alt}" loading="lazy" width="360" height="240">`;
      button.onclick = async () => {
        stopFilm();
        button.setAttribute("aria-pressed", "true");
        $("view-credit").innerHTML = `Photo: <a href="${s.page}">${s.author}</a>, ${s.licence}`;
        showPhoto(await createImageBitmap(await (await fetch(`samples/${s.file}`)).blob()));
        $("view").scrollIntoView({ block: "nearest" });
      };
      return button;
    }),
  );
  showSaved(samples.find((s) => s.seen));
}

// Until a picture is chosen, the page shows a photo with what the networks saw in it earlier.
async function showSaved(sample) {
  if (!sample) return;
  const image = new Image();
  image.src = `samples/${sample.file}`;
  await image.decode();
  if (state.source) return;
  $("view-credit").innerHTML = `Photo: <a href="${sample.page}">${sample.author}</a>, ${sample.licence}`;
  const canvas = $("picture");
  state.size = [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight];
  canvas.getContext("2d").drawImage(image, 0, 0);
  state.cars = sample.seen;
  state.source = "saved";
  $("samples").children[
    [...$("samples").children].findIndex((b) => b.querySelector("img").src.endsWith(`/${sample.file}`))
  ]?.setAttribute("aria-pressed", "true");
  document.fonts.load("600 16px Mona").then(draw, draw);
  showCars();
}

// --- Where pictures come from ---
async function openFile(file) {
  stopFilm();
  $("view-credit").textContent = "";
  if (file.type.startsWith("image/")) {
    try {
      return showPhoto(await createImageBitmap(file));
    } catch {
      return note("This picture could not be opened. Try a JPEG or PNG file.");
    }
  }
  const film = $("film");
  film.onerror = () => note("This browser can't play that video. An MP4 file works almost everywhere.");
  film.src = state.url = URL.createObjectURL(file);
  startFilm("file");
}

async function useCamera() {
  stopFilm();
  $("view-credit").textContent = "";
  try {
    $("film").srcObject = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment", width: { ideal: 1280 } },
    });
  } catch {
    return note("The camera is not available. Allow it in your browser's settings for this page, then try again.");
  }
  startFilm("camera");
}

function stopFilm() {
  const film = $("film");
  state.source = null;
  film.onerror = film.onloadeddata = film.onseeked = null;
  film.pause();
  film.srcObject?.getTracks().forEach((t) => t.stop());
  film.srcObject = null;
  if (film.hasAttribute("src")) {
    film.removeAttribute("src");
    film.load();
  }
  if (state.url) {
    URL.revokeObjectURL(state.url);
    state.url = null;
  }
  film.hidden = $("handles").hidden = $("film-pause").hidden = true;
  $("passed").hidden = $("ask").hidden = true;
  for (const b of $("samples").children) b.setAttribute("aria-pressed", "false");
  state.worker?.postMessage({ kind: "restart" });
}

function worker() {
  if (state.worker) return state.worker;
  state.worker = new Worker("vision.js", { type: "module" });
  state.worker.onmessage = ({ data }) => {
    if (data.kind === "loading")
      return note(data.text && `${data.text}${data.part ? ` ${Math.round(100 * data.part)}%` : ""}…`);
    if (data.id !== state.id) {
      state.busy = false;
      return;
    } // an answer for an older picture
    state.busy = false;
    if (data.kind === "failed")
      return note(`The cars could not be looked for: ${data.text}. Check your connection and try again.`);
    seen(data);
  };
  state.worker.onerror = () =>
    note("This browser can't run the networks. A current Chrome, Edge, Firefox or Safari can.");
  return state.worker;
}

const note = (text) => {
  $("view-note").textContent = text || "";
  $("view-note").hidden = !text;
};

function showPhoto(image) {
  state.size = [image.width, image.height];
  state.cars = [];
  state.source = "photo";
  const canvas = $("picture");
  [canvas.width, canvas.height] = state.size;
  canvas.getContext("2d").drawImage(image, 0, 0);
  canvas.hidden = false;
  draw();
  showCars();
  note("Looking for cars…");
  worker().postMessage({ kind: "photo", id: ++state.id, image }, [image]);
}

function startFilm(source) {
  const film = $("film");
  state.source = source;
  state.id++;
  state.busy = state.answered = false;
  state.cars = [];
  film.hidden = $("handles").hidden = $("film-pause").hidden = false;
  $("picture").hidden = true;
  $("passed").hidden = false;
  resetTiming();
  showCars();
  note("Starting…");
  film.onloadedmetadata = () => {
    state.size = [film.videoWidth, film.videoHeight];
    draw();
  };
  film.onloadeddata = () => {
    if (source === "file") film.currentTime = 0.001;
  }; // a still video shows no picture before the first jump
  film.onseeked = () => {
    if (source === "file") look(film.currentTime);
  };
  halt(false);
  if (source === "file") return;
  const next = (now) => {
    if (state.source !== source) return;
    look(now / 1000);
    wait();
  };
  const wait = () =>
    film.requestVideoFrameCallback ? film.requestVideoFrameCallback(next) : requestAnimationFrame(next);
  wait();
}

// Sends the picture that the film shows now to the networks, unless they are still busy.
function look(time, tries = 20) {
  const film = $("film");
  if (state.busy || !film.videoWidth) return;
  state.busy = true;
  state.asked = performance.now();
  const id = state.id,
    scale = Math.min(1, 1280 / film.videoWidth);
  if (state.source === "file") {
    // kept, so that the marks appear on the picture they belong to
    state.kept ||= document.createElement("canvas");
    [state.kept.width, state.kept.height] = [film.videoWidth * scale, film.videoHeight * scale];
    state.kept.getContext("2d").drawImage(film, 0, 0, state.kept.width, state.kept.height);
  }
  createImageBitmap(film, {
    resizeWidth: Math.round(film.videoWidth * scale),
    resizeHeight: Math.round(film.videoHeight * scale),
  }).then(
    (image) => worker().postMessage({ kind: "film", id, time, image }, [image]),
    () => {
      if (id !== state.id) return;
      state.busy = false;
      if (state.source !== "file") return; // a camera sends the next picture by itself
      if (tries)
        setTimeout(() => id === state.id && look(time, tries - 1), 100); // the first one is sometimes not ready
      else note("The pictures of this video could not be read. Try another file, such as an MP4.");
    },
  );
}

function halt(yes) {
  const film = $("film"),
    stepping = state.source === "file";
  state.halted = yes;
  if (!yes && stepping && film.currentTime && film.currentTime >= film.duration) {
    // once more from the start
    state.worker?.postMessage({ kind: "restart" });
    resetTiming();
    film.currentTime = 0.001;
  } else if (!stepping) {
    if (yes) film.pause();
    else film.play().catch(() => halt(true));
  } else if (!yes && state.answered) step();
  $("film-pause").textContent = yes ? "Go on" : "Pause";
}

// A video file is not played but moved on picture by picture, each time after an answer. Browsers
// skip parts of a video when its speed changes or the computer is busy, and a car could pass unseen.
const STEP = 1 / 15;
function step() {
  const film = $("film"),
    id = state.id;
  if (state.halted || state.busy) return;
  if (film.currentTime >= film.duration) {
    state.halted = true;
    $("film-pause").textContent = "Watch again";
    return;
  }
  clearTimeout(state.timer);
  state.timer = setTimeout(
    () => {
      // never faster than the real speed
      if (id === state.id && !state.halted) film.currentTime = Math.min(film.duration, film.currentTime + STEP);
    },
    Math.max(0, 1000 * STEP - (performance.now() - state.asked)),
  );
}

// --- What the networks saw ---
function seen({ cars, took, engine, size, time }) {
  const [w, h] = size;
  state.cars = cars.map((c) => ({ ...c, box: [c.box[0] / w, c.box[1] / h, c.box[2] / w, c.box[3] / h] }));
  if (state.source === "photo")
    note(cars.length ? "" : "No Formula 1 car found. Try a picture in which a car is larger.");
  else {
    note("");
    const live = state.cars.map((c) => ({ ...c, id: c.id, box: c.box }));
    for (const [car, when] of state.timing.update(live, time)) passed(car, when);
  }
  if (state.source === "file") {
    state.answered = true;
    const canvas = $("picture");
    [canvas.width, canvas.height] = [state.kept.width, state.kept.height];
    canvas.getContext("2d").drawImage(state.kept, 0, 0);
    canvas.hidden = false;
    step();
  }
  $("ask").hidden = false;
  $("view-note").title = `${Math.round(took)} ms on the ${engine}`;
  draw();
  showCars(took);
}

const teamOf = (d) => HEIR[d.team] || d.team;
const drivers = () => state.tools.site()?.race.drivers || [];

// The two drivers of the team in the chosen race, the likelier one first.
function candidates(car) {
  return drivers()
    .filter((d) => teamOf(d) === car.team)
    .map((d) => ({ ...d, chance: car.drivers[d.name] ?? 0.5 }))
    .sort((a, b) => b.chance - a.chance);
}

function showCars() {
  if (!state.source) return;
  const box = $("cars");
  if (!state.cars.length) {
    box.innerHTML = `<p class="empty">${state.source === "photo" ? "" : "No car in the picture right now."}</p>`;
    return;
  }
  const cars = [...state.cars].sort((a, b) => b.box[2] - b.box[0] - (a.box[2] - a.box[0])).slice(0, 6);
  box.replaceChildren(
    ...cars.map((car) => {
      const people = candidates(car),
        row = document.createElement("div");
      row.className = "car";
      row.style.setProperty("--c", people[0]?.colour || "var(--quiet)");
      row.innerHTML = `<b>${people[0]?.teamName || state.tools.teamName(car.team)}${car.sure < 0.5 ? "?" : ""}</b><span>${Math.round(100 * car.sure)}% sure</span>`;
      const plan = document.createElement("p");
      if (!people.length) plan.textContent = "This team is not in the chosen race.";
      for (const d of people) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = `${d.last} ${Math.round(100 * d.chance)}%`;
        button.title = `Plan the race of ${d.first} ${d.last}`;
        button.onclick = () => state.tools.choose(d.name);
        plan.append(button);
      }
      row.append(plan);
      return row;
    }),
  );
  if (state.source === "saved")
    box.insertAdjacentHTML(
      "beforeend",
      `<p class="empty saved">This result is from an earlier run. Choose a photo and your own device does the work. The first time, it loads two networks, about 110 MB.</p>`,
    );
}

// --- Asking the language model ---
const reply = (text, isAnswer) => {
  $("reply").textContent = text;
  $("reply").className = isAnswer ? "answer" : "";
};

function askModel(kind, image, question, onPart) {
  if (!state.asker) {
    state.asker = new Worker("ask.js", { type: "module" });
    state.waiting = new Map();
    state.asker.onmessage = ({ data }) => {
      if (data.kind === "loading")
        return reply(
          `Loading the language model: ${Math.round(data.done / 1e6)} of ${Math.round(data.total / 1e6)} MB…`,
        );
      const one = state.waiting.get(data.id);
      if (data.kind === "part") return one?.onPart?.(data.part);
      state.waiting.delete(data.id);
      data.kind === "answer" ? one?.done(data.text) : one?.fail(new Error(data.text));
    };
  }
  reply("The language model is looking…");
  const id = ++state.id2;
  return new Promise((done, fail) => {
    state.waiting.set(id, { done, fail, onPart });
    state.asker.postMessage({ kind, id, image, question }, [image]);
  });
}

// The whole picture, or one car of it with a small margin.
function cut([x1, y1, x2, y2] = [0, 0, 1, 1]) {
  const source = $("picture").hidden ? $("film") : $("picture"),
    [w, h] = $("picture").hidden ? state.size : [source.width, source.height];
  const left = Math.max(0, x1 - 0.02),
    top = Math.max(0, y1 - 0.02);
  return createImageBitmap(
    source,
    left * w,
    top * h,
    Math.max(8, (Math.min(1, x2 + 0.02) - left) * w),
    Math.max(8, (Math.min(1, y2 + 0.02) - top) * h),
  );
}

async function withModel(job) {
  const buttons = $("ask").querySelectorAll("button");
  if (state.source === "file") halt(true);
  buttons.forEach((b) => (b.disabled = true));
  try {
    await job();
  } catch (error) {
    reply(`That did not work: ${error.message}.`);
  }
  buttons.forEach((b) => (b.disabled = false));
}

const ask = (question) =>
  withModel(async () => {
    const cars = [...state.cars]
      .sort((a, b) => a.box[0] - b.box[0])
      .map((c) => candidates(c)[0]?.teamName || state.tools.teamName(c.team));
    const known = cars.length
      ? `Formula 1 cars in this picture, from left to right: ${cars.join(", ")}. These names are right.\n`
      : "";
    let text = "";
    const whole = await askModel(
      "ask",
      await cut(),
      `${known}${question}\nAnswer in one or two short sentences. Say so if the picture does not show it.`,
      (part) => reply((text += part), true),
    );
    reply(whole, true);
  });

// Only a complete number with two digits counts. When the model can't read anything, it often says
// "1", which is also Norris's number. On 84 photos this rule named 15 drivers, all of them right.
export function whoseNumber(read, people) {
  const digits = (read.match(/\d+/) || [""])[0];
  return digits.length < 2 ? null : people.find((d) => String(d.number) === digits) || null;
}

const readNumbers = () =>
  withModel(async () => {
    const said = [],
      id = state.id;
    for (const car of state.cars.filter((c) => candidates(c).length > 1).slice(0, 5)) {
      const read = await askModel("number", await cut(car.box), "What number is on the car? Give only the number.");
      if (id !== state.id) return reply(""); // another picture was opened meanwhile
      const people = candidates(car),
        d = whoseNumber(read, people);
      if (!d) {
        said.push(`${people[0].teamName}: no clear number`);
        continue;
      }
      car.drivers = Object.fromEntries(people.map((p) => [p.name, p.name === d.name ? 0.95 : 0.05]));
      said.push(`${d.number} is ${d.last}`);
    }
    reply(said.length ? `${said.join(". ")}.` : "There is no car with two possible drivers in the picture.", true);
    draw();
    showCars();
  });

// --- Timing ---
function resetTiming() {
  state.timing = new TimingLine(...state.line);
  state.standings = new Standings(drivers().map((d) => [d.name, teamOf(d)]));
  state.passings = [];
  $("passings").innerHTML =
    `<li class="empty">No car has crossed the yellow line yet. Drag its ends to where the cars pass.</li>`;
  const total = state.tools.site()?.race.total || 50;
  $("at-lap").max = total - 1;
  $("at-lap").value = Math.round(total / 2);
  $("order-chances").replaceChildren();
  $("at-lap-text").textContent = $("at-lap").value;
}

function passed(car, when) {
  const name = state.standings.add(car.team, when, car.drivers),
    d = drivers().find((x) => x.name === name);
  if (!d) return;
  const sure = (car.drivers[name] ?? 0.5) > 0.65 || candidates(car).length < 2;
  const last = state.passings.at(-1);
  state.passings.push({ d, when });
  if (state.passings.length === 1) $("passings").replaceChildren();
  $("passings").insertAdjacentHTML(
    "beforeend",
    `<li style="--c:${d.colour}"><b${sure ? "" : ` title="Or the team-mate. Reading the car numbers decides"`}>${d.code}${sure ? "" : "?"}</b><span>${last ? `+${(when - last.when).toFixed(2)} s` : "first"}</span></li>`,
  );
  $("passings").scrollTop = 1e6;
  showChances();
}

function showChances() {
  const lap = +$("at-lap").value;
  $("at-lap-text").textContent = lap;
  if (!state.passings.length) return;
  const order = state.standings
    .order()
    .filter((r) => r.laps)
    .map((r) => r.name);
  const rows = state.tools.chances(order, lap).slice(0, 5);
  $("order-chances").innerHTML = rows
    .map(
      ({ d, win }) =>
        `<div class="chance" style="--c:${d.colour};--w:${Math.max(1, 100 * win)}%"><span>${d.last}</span><i></i><b>${state.tools.percent(win)}</b></div>`,
    )
    .join("");
}

// --- Drawing over the picture ---
function frameOf() {
  // where the picture lies inside the view
  const { clientWidth: W, clientHeight: H } = $("view"),
    [w, h] = state.size,
    s = Math.min(W / w, H / h);
  return { x: (W - w * s) / 2, y: (H - h * s) / 2, w: w * s, h: h * s };
}

function draw() {
  if (state.source) $("view").style.setProperty("--shape", Math.max(0.8, Math.min(2.2, state.size[0] / state.size[1])));
  const canvas = $("marks"),
    view = $("view"),
    f = frameOf(),
    sharp = devicePixelRatio || 1;
  canvas.width = view.clientWidth * sharp;
  canvas.height = view.clientHeight * sharp;
  const c = canvas.getContext("2d");
  c.scale(sharp, sharp);
  if (state.source === "file" || state.source === "camera") {
    const [a, b] = state.line.map(([x, y]) => [f.x + x * f.w, f.y + y * f.h]);
    c.strokeStyle = "#ffc800";
    c.lineWidth = 3;
    c.setLineDash([10, 7]);
    c.beginPath();
    c.moveTo(...a);
    c.lineTo(...b);
    c.stroke();
    c.setLineDash([]);
    [...$("handles").children].forEach((el, i) => {
      const p = [a, b][i];
      el.style.left = `${p[0]}px`;
      el.style.top = `${p[1]}px`;
    });
  }
  const large = f.w < 560 ? 12 : 14,
    tall = large + 9;
  c.font = `600 ${large}px Mona, sans-serif`;
  c.textBaseline = "middle";
  for (const car of state.cars) {
    const [d] = candidates(car),
      colour = d?.colour || "#ffffff";
    const x = f.x + car.box[0] * f.w,
      y = f.y + car.box[1] * f.h,
      w = (car.box[2] - car.box[0]) * f.w,
      h = (car.box[3] - car.box[1]) * f.h;
    corners(c, x, y, w, h, colour);
    const text =
        d && d.chance > 0.65 ? d.code : (d ? d.teamName : state.tools.teamName(car.team)) + (car.sure < 0.5 ? "?" : ""),
      wide = c.measureText(text).width + 24;
    const ty = y > 30 ? y - tall - 4 : y + 4;
    c.fillStyle = "rgba(14,16,19,.9)";
    c.beginPath();
    c.roundRect(x, ty, wide, tall, 4);
    c.fill();
    c.fillStyle = colour;
    c.fillRect(x + 6, ty + 6, 3, tall - 12);
    c.fillStyle = "#fff";
    c.fillText(text, x + 14, ty + tall / 2 + 1);
  }
}

function corners(c, x, y, w, h, colour) {
  const l = Math.min(26, w / 3, h / 3);
  for (const [style, width] of [
    ["#000", 6],
    [colour, 3],
  ]) {
    c.strokeStyle = style;
    c.lineWidth = width;
    c.lineCap = "square";
    c.beginPath();
    for (const [px, py, sx, sy] of [
      [x, y, 1, 1],
      [x + w, y, -1, 1],
      [x + w, y + h, -1, -1],
      [x, y + h, 1, -1],
    ]) {
      c.moveTo(px + sx * l, py);
      c.lineTo(px, py);
      c.lineTo(px, py + sy * l);
    }
    c.stroke();
  }
}

function setupLine() {
  [...$("handles").children].forEach((handle, i) => {
    const place = (x, y) => {
      state.line[i] = [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];
      state.timing = new TimingLine(...state.line);
      draw();
    };
    handle.onpointerdown = (e) => {
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      const r = $("view").getBoundingClientRect(),
        f = frameOf();
      handle.onpointermove = (e) => place((e.clientX - r.left - f.x) / f.w, (e.clientY - r.top - f.y) / f.h);
    };
    handle.onpointerup = handle.onpointercancel = () => {
      handle.onpointermove = null;
    };
    handle.onkeydown = (e) => {
      const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] || [];
      if (dx === undefined) return;
      e.preventDefault();
      place(state.line[i][0] + dx * 0.01, state.line[i][1] + dy * 0.01);
    };
  });
}

function setupDrop() {
  const view = $("view");
  view.ondragover = (e) => {
    e.preventDefault();
    view.classList.add("over");
  };
  view.ondragleave = () => view.classList.remove("over");
  view.ondrop = (e) => {
    e.preventDefault();
    view.classList.remove("over");
    if (e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]);
  };
}
