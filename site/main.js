import FIGS from "./figures/figures.js";
import HL from "./figures/hairline.js";

const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let paused = reduced.matches;
const drawn = new Map();

// Each drawing mounts when it is close to the screen and tours by itself unless motion is paused.
HL.inject(document);
const seen = new IntersectionObserver((entries) => entries.forEach((e) => {
  if (!e.isIntersecting || !e.target.offsetWidth) return;
  seen.unobserve(e.target);
  const el = e.target, fig = FIGS[el.dataset.hairline];
  const svg = HL.mk("svg", { viewBox: "0 0 400 320", focusable: "false" }, el);
  fig.mount({ stage: el, svg, read: { textContent: "" } }, fig.range[1]);
  drawn.set(el, { fig, tour: paused ? null : HL.tour(el, fig.tour) });
}), { rootMargin: "300px 0px" });
document.querySelectorAll("[data-hairline]").forEach((el) => seen.observe(el));

const toggle = document.getElementById("motion");
const word = document.getElementById("word");
function setPaused(next) {
  paused = next;
  document.body.classList.toggle("paused", paused);
  toggle.textContent = paused ? "Play animations" : "Pause animations";
  drawn.forEach((d, el) => {
    if (paused) { d.tour?.stop(); d.tour = null; } else d.tour ??= HL.tour(el, d.fig.tour);
  });
}
setPaused(paused);
toggle.addEventListener("click", () => setPaused(!paused));

const words = ["projects", "client requests", "approvals", "team docs"];
let at = 0;
setInterval(() => {
  if (paused || document.hidden) return;
  word.classList.add("out");
  setTimeout(() => { at = (at + 1) % words.length; word.textContent = words[at]; word.classList.remove("out"); }, 250);
}, 2600);

const tabs = [...document.querySelectorAll("[role=tab]")];
function show(tab) {
  tabs.forEach((t) => {
    const on = t === tab;
    t.setAttribute("aria-selected", on);
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute("aria-controls")).hidden = !on;
  });
}
tabs.forEach((t, i) => {
  t.addEventListener("click", () => show(t));
  t.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const next = tabs[(i + step + tabs.length) % tabs.length];
    next.focus();
    show(next);
  });
});

// The example review: a try-it of what a client sees. Nothing is sent anywhere.
const state = document.getElementById("review-state"), note = document.getElementById("review-note");
document.querySelectorAll("[data-review]").forEach((b) => b.addEventListener("click", () => {
  const ok = b.dataset.review === "approve";
  state.textContent = ok ? "Done" : "In progress";
  state.className = ok ? "tag g" : "tag b";
  note.textContent = ok ? "Approved. The work item is completed, and the first answer is final." : "In the real portal the client adds a note, and the work goes back to the team.";
}));
