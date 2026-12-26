// "Show me around": six steps that work the real controls, one after the other. Whatever was set up
// before is put back at the end.
const WAIT = 420;
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
let end = null; // closes the tour that is running

// steps: [{at: selector, title, text, go, clear}]. go works the controls and may return a new text.
// The card stands above the control, or below it if it would hide the one in clear.
export function startTour(steps, restore) {
  end?.();
  const card = document.createElement("div"),
    back = document.activeElement;
  card.className = "tour";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "A short tour");
  card.innerHTML = `<div aria-live="polite"><h2></h2><p></p></div><footer><span></span><button type="button" class="leave">Close</button><button type="button" class="next"></button></footer>`;
  document.body.append(card);
  const [title, text, count, leave, next] = ["h2", "p", "span", ".leave", ".next"].map((s) => card.querySelector(s));
  let number = -1,
    marked = null,
    turn = 0;

  const put = () => {
    if (!marked) return;
    const { clear } = steps[number],
      r = marked.getBoundingClientRect(),
      w = card.offsetWidth,
      h = card.offsetHeight;
    const above = (clear ? document.querySelector(clear).getBoundingClientRect().top - 32 : r.top - 14) - h,
      below = r.bottom + 14,
      fits = below + h <= innerHeight - 8;
    const top = above >= 8 && !(clear && fits) ? above : fits ? below : innerHeight - h - 8;
    card.style.transform = `translate(${Math.round(Math.max(8, Math.min(innerWidth - w - 8, r.left)))}px, ${Math.round(Math.max(8, top))}px)`;
  };
  const mark = (selector) => {
    marked?.classList.remove("toured");
    marked = selector ? document.querySelector(selector) : null;
    marked?.classList.add("toured");
  };
  const show = async (k) => {
    const mine = ++turn,
      step = steps[k];
    number = k;
    mark(step.at);
    title.textContent = step.title;
    text.textContent = step.text;
    count.textContent = `${k + 1} of ${steps.length}`;
    next.textContent = k === steps.length - 1 ? "Done" : "Next";
    const r = marked.getBoundingClientRect();
    if (r.top < card.offsetHeight + 24 || r.bottom > innerHeight - 8)
      scrollBy({ top: r.bottom - innerHeight * 0.8, behavior: calm ? "auto" : "smooth" });
    put();
    await pause(WAIT);
    if (mine !== turn) return;
    const more = await step.go?.(() => mine === turn);
    if (more && mine === turn) {
      text.textContent = more;
      put();
    }
  };
  const close = () => {
    if (!end) return;
    end = null;
    turn++;
    mark(null);
    card.remove();
    removeEventListener("scroll", put);
    removeEventListener("resize", put);
    removeEventListener("keydown", key);
    restore();
    back?.focus?.({ preventScroll: true });
  };
  const key = (e) => {
    if (e.key === "Escape") close();
  };
  end = close;
  addEventListener("scroll", put, { passive: true });
  addEventListener("resize", put);
  addEventListener("keydown", key);
  leave.onclick = close;
  next.onclick = () => (number === steps.length - 1 ? close() : show(number + 1));
  show(0);
  next.focus({ preventScroll: true });
}

export const endTour = () => end?.();
