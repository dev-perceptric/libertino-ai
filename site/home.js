// The homepage's moving parts: the changing word, the tabs, the four demos and the line drawings.
const $ = (q, el = document) => el.querySelector(q);
const $$ = (q, el = document) => [...el.querySelectorAll(q)];
const icon = (n) => `<svg class="i" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const calm = matchMedia("(prefers-reduced-motion: reduce)");
let paused = calm.matches;
const onPause = [];

// ---- The word that changes in the heading ----
{
  const words = ["projects", "clients", "requests", "approvals"], el = $(".rot span");
  let at = 0;
  setInterval(() => {
    if (paused || document.hidden) return;
    el.classList.add("out");
    setTimeout(() => { at = (at + 1) % words.length; el.textContent = words[at]; el.classList.remove("out"); }, 260);
  }, 2800);
}

// ---- Tabs. They take turns until someone touches one ----
{
  const use = $(".use"), tabs = $$("[role=tab]"), panels = $$("[role=tabpanel]");
  let at = 0, auto = true, seen = false, timer;
  const show = (i, focus) => {
    at = i;
    tabs.forEach((t, k) => { t.setAttribute("aria-selected", k === i); t.tabIndex = k === i ? 0 : -1; panels[k].inert = k !== i; });
    if (focus) tabs[i].focus({ preventScroll: true });
  };
  const run = () => {
    clearInterval(timer);
    const on = auto && !paused && seen && innerWidth > 900;
    use.classList.toggle("auto", on);
    if (on) timer = setInterval(() => { if (!document.hidden) show((at + 1) % tabs.length); }, 10000);
  };
  const stop = () => { if (auto) { auto = false; run(); } };
  tabs.forEach((t, i) => t.addEventListener("click", () => { stop(); show(i); t.scrollIntoView({ block: "nearest", inline: "center" }); }));
  $("[role=tablist]").addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) { e.preventDefault(); stop(); show((at + step + tabs.length) % tabs.length, true); }
  });
  $(".pn").addEventListener("pointerover", stop);
  $(".pn").addEventListener("focusin", stop);
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; run(); }).observe(use);
  onPause.push(run);
}

// ---- Projects: one set of tasks, three ways to see it ----
{
  const LANES = [["To do", "#8a94ab"], ["In progress", "#1f4fe0"], ["In review", "#d98324"], ["Done", "#1c9a63"]];
  const WHO = { JO: "#5b3fc4", SK: "#1f4fe0", LI: "#b4552a" };
  const tasks = [
    { t: "Write the menu page", who: "LI", due: "Mar 12", lane: 0, l: 42, w: 22 },
    { t: "Set up online orders", who: "SK", due: "Mar 18", lane: 0, l: 55, w: 38 },
    { t: "Build the homepage", who: "SK", due: "Mar 7", lane: 1, l: 22, w: 34 },
    { t: "Pick the bread photos", who: "JO", due: "Mar 6", lane: 1, l: 18, w: 18 },
    { t: "Phone layout", who: "JO", due: "Mar 5", lane: 2, l: 14, w: 20 },
    { t: "Colors and lettering", who: "JO", due: "Mar 1", lane: 3, l: 2, w: 18 },
    { t: "Site map", who: "LI", due: "Feb 27", lane: 3, l: 0, w: 12 },
  ].map((x, id) => ({ ...x, id }));
  const stage = $("#stage"), av = (w) => `<span class="av" style="--c:${WHO[w]}">${w}</span>`;
  let view = "board", held = null;
  const html = {
    board: () => `<div class="kb">${LANES.map(([n, c], i) => { const mine = tasks.filter((x) => x.lane === i); return `<div data-lane="${i}"><h3><i class="dt" style="--c:${c}"></i>${n} <span>${mine.length}</span></h3>${mine.map((x) => `<article class="cd" draggable="true" data-id="${x.id}"><b>${x.t}</b><div>${x.due}<span class="row" style="gap:4px">${i < 3 ? `<button type="button" class="mv" aria-label="Move ${x.t} to ${LANES[i + 1][0]}" title="Move to ${LANES[i + 1][0]}">${icon("arrow")}</button>` : ""}${av(x.who)}</span></div></article>`).join("")}</div>`; }).join("")}</div>`,
    list: () => `<ul class="ls">${LANES.flatMap(([n], i) => tasks.filter((x) => x.lane === i).map((x) => `<li data-id="${x.id}"><b>${x.t}</b><span><span class="st ${["", "s1", "s0", "s2"][i]}">${n}</span></span><small>${x.due}</small>${av(x.who)}</li>`)).join("")}</ul>`,
    time: () => `<div class="tl"><header><span>Task</span><span>Feb 24</span><span>Mar 3</span><span>Mar 10</span><span>Mar 17</span></header><ul>${[...tasks].sort((a, b) => a.l - b.l).map((x, k) => `<li><span>${x.t}</span><span class="tr"><i style="--l:${x.l}%;--w:${x.w}%;--c:${LANES[x.lane][1]};--d:${k * 55}ms"></i></span></li>`).join("")}</ul></div>`,
  };
  // Cards glide from where they were to where they land.
  const draw = (glide) => {
    const was = new Map($$("[data-id]", stage).map((e) => [e.dataset.id, e.getBoundingClientRect()]));
    const scroll = $(".kb", stage)?.scrollLeft ?? 0;
    stage.innerHTML = html[view]();
    if ($(".kb", stage)) $(".kb", stage).scrollLeft = scroll;
    if (!glide || calm.matches) return;
    for (const e of $$("[data-id]", stage)) {
      const a = was.get(e.dataset.id), b = e.getBoundingClientRect();
      if (a && (a.left !== b.left || a.top !== b.top)) e.animate([{ transform: `translate(${a.left - b.left}px,${a.top - b.top}px)`, zIndex: 2 }, { transform: "none" }], { duration: 520, easing: "cubic-bezier(.2,.8,.2,1)" });
    }
  };
  const move = (id, lane) => {
    const i = tasks.findIndex((x) => x.id === +id);
    if (i < 0 || tasks[i].lane === lane) return;
    const [x] = tasks.splice(i, 1);
    x.lane = lane;
    tasks.unshift(x);
    draw(true);
  };
  $$("[data-view]").forEach((b) => b.addEventListener("click", () => { view = b.dataset.view; $$("[data-view]").forEach((x) => x.setAttribute("aria-pressed", x === b)); draw(true); }));
  stage.addEventListener("click", (e) => {
    const b = e.target.closest(".mv");
    if (!b) return;
    const card = b.closest("[data-id]"), id = card.dataset.id;
    move(id, +card.parentElement.dataset.lane + 1);
    ($(`[data-id="${id}"] .mv`, stage) ?? $("[data-view=board]")).focus({ preventScroll: true });
  });
  stage.addEventListener("dragstart", (e) => { held = e.target.closest?.("[data-id]"); held?.classList.add("drag"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", ""); });
  stage.addEventListener("dragend", () => { held?.classList.remove("drag"); held = null; $$(".over", stage).forEach((x) => x.classList.remove("over")); });
  stage.addEventListener("dragover", (e) => { const l = e.target.closest?.("[data-lane]"); $$(".over", stage).forEach((x) => x !== l && x.classList.remove("over")); if (l && held) { e.preventDefault(); l.classList.add("over"); } });
  stage.addEventListener("drop", (e) => { const l = e.target.closest?.("[data-lane]"); if (l && held) { e.preventDefault(); move(held.dataset.id, +l.dataset.lane); } });
  draw();
}

// ---- Client requests: a short guided form, and where it lands ----
{
  const wz = $("#wz"), inbox = $("#wz-in"), count = $("#wz-count");
  const STEPS = [["What do you need?", "Pick the closest match, so the right questions come next.", ["A new page", "Social posts", "A small fix"]], ["When do you need it?", "A rough idea is fine.", ["This week", "Next week", "There’s no rush"]]];
  let answers = [], state = "idle";
  const waiting = () => { count.textContent = "0 new requests"; count.classList.remove("new"); inbox.innerHTML = `<p class="em">Nothing new yet. Answer the two questions, and your client’s request will land here.</p>`; };
  const form = (focus) => {
    const i = answers.length, bar = `<div class="pg"><i style="width:${[12, 56, 100][i]}%"></i></div>`;
    if (i < 2) {
      const [q, help, opts] = STEPS[i];
      wz.innerHTML = `${bar}<div class="step"><h3 tabindex="-1">${q}</h3><p>${help}</p>${opts.map((o, k) => `<button type="button" class="op"><kbd>${"ABC"[k]}</kbd>${o}</button>`).join("")}</div>`;
      $$(".op", wz).forEach((b) => b.addEventListener("click", () => { answers.push(b.textContent.slice(1)); form(true); }));
    } else {
      const [title, text, status, look] = {
        idle: ["Request sent", "Northside Studio has it now. You’ll get an email when they accept it.", "Received", ""],
        accepted: ["Request accepted", "Northside Studio added it to their list of work.", "Received", ""],
        started: ["Your request is in progress", "Northside Studio started on it. You can follow it from here.", "In progress", "in_progress"],
      }[state];
      wz.innerHTML = `${bar}<div class="step"><span class="bigc">${icon("check")}</span><h3 tabindex="-1">${title}</h3><p>${text}</p><p><span class="st ${look}">${status}</span></p><button type="button" class="ln2">Start over</button></div>`;
      $(".ln2", wz).addEventListener("click", () => { answers = []; state = "idle"; waiting(); form(true); });
      if (state === "idle") land();
    }
    if (focus) $("h3", wz).focus({ preventScroll: true });
  };
  const land = () => {
    count.textContent = "1 new request"; count.classList.add("new");
    inbox.innerHTML = `<div class="rq"><h3>${answers[0]} for Riverside Bakery</h3><dl><dt>From</dt><dd>Maya</dd><dt>Needs it</dt><dd>${answers[1]}</dd><dt>Goes to</dt><dd>Riverside Bakery website</dd></dl><div class="row"><button type="button" class="b p">Accept</button><span style="color:var(--muted);font-size:15px">It joins your board right away.</span></div></div>`;
    const row = $(".row", inbox), next = (b, words, then) => {
      row.innerHTML = `${b}<span style="color:var(--muted);font-size:15px">${words}</span>`;
      if (then) { $("button", row).addEventListener("click", then); $("button", row).focus({ preventScroll: true }); }
      form();
    };
    $(".b", row).addEventListener("click", () => {
      state = "accepted";
      count.textContent = "0 new requests"; count.classList.remove("new");
      next(`<button type="button" class="b p">Start work</button>`, "It’s on your board, and Maya got an email.", () => {
        state = "started";
        next(`<span class="st in_progress">In progress</span>`, "Maya can see it in the portal.");
      });
    });
  };
  waiting();
  form();
}

// ---- Approvals ----
{
  const rv = $("#rv"), log = $("#log");
  const loaf = `<svg viewBox="0 0 200 140" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="200" height="140" fill="#ffd9bf"/><ellipse cx="104" cy="112" rx="82" ry="10" fill="#f3b98f"/><path d="M28 98c0-38 34-58 76-58s76 20 76 58c0 9-7 14-16 14H44c-9 0-16-5-16-14z" fill="#b4672f"/><path d="M36 92c4-28 32-42 68-42s64 14 68 42" fill="none" stroke="#d98b4d" stroke-width="7" stroke-linecap="round"/><path d="M70 58c10 8 14 20 14 34M102 52c10 9 14 22 14 38M134 57c8 8 12 19 12 33" fill="none" stroke="#ffe6cf" stroke-width="6" stroke-linecap="round"/></svg>`;
  const line = (c, b, s) => `<li style="--c:${c}"><b>${b}</b><small>${s}</small></li>`;
  const past = line("#b8c1d4", "Version 1 sent", "Monday") + line("#d98324", "Maya asked for changes", "“Can the bread be bigger?”") + line("#1f4fe0", "Version 2 sent by Jo", "This morning");
  const card = () => {
    log.innerHTML = past + line("#d98324", "Waiting for Riverside Bakery", "The task shows “Needs your review” in their portal");
    rv.innerHTML = `<div class="step"><h3 tabindex="-1">Ready for your review</h3><p>Version 2, sent by Jo this morning</p><div class="pv"><div><strong>Bread worth waking up for</strong><span>Order for pickup</span></div>${loaf}</div><div class="row"><button type="button" class="b p" data-y>${icon("check")}Approve</button><button type="button" class="b" data-n>Ask for changes</button></div></div>`;
    $("[data-y]", rv).addEventListener("click", () => end(true));
    $("[data-n]", rv).addEventListener("click", ask);
  };
  const ask = () => {
    rv.innerHTML = `<div class="step"><h3>What would you like to change?</h3><p><label for="chg">Clear details help the team get the next version right.</label></p><textarea id="chg" maxlength="120">Could the button say “Order now”?</textarea><div class="row"><button type="button" class="b p">Send changes</button><button type="button" class="b" data-b>Back</button></div></div>`;
    $("#chg").focus({ preventScroll: true });
    $(".p", rv).addEventListener("click", () => end(false, $("#chg").value.trim()));
    $("[data-b]", rv).addEventListener("click", card);
  };
  const end = (yes, words) => {
    rv.innerHTML = `<div class="step"><span class="bigc">${icon("check")}</span><h3 tabindex="-1">${yes ? "Approved, thank you" : "Your changes are on their way"}</h3><p>The team knows and will take it from here.</p><button type="button" class="ln2">Start over</button></div>`;
    log.innerHTML = past + (yes ? line("#1c9a63", "Maya approved version 2", "Just now") + line("#1c9a63", "Task moved to Done", "Nobody had to update it") : line("#d98324", "Maya asked for changes", "") + line("#1f4fe0", "Task moved to In progress", "Ready for version 3"));
    if (!yes) $$("small", log)[3].textContent = words ? `“${words}”` : "Just now";
    $("h3", rv).focus({ preventScroll: true });
    $(".ln2", rv).addEventListener("click", card);
  };
  card();
}

// ---- What the client sees ----
{
  const items = [["Build the homepage", "Sam, due March 7", "in_progress", "In progress", 1], ["Phone layout, version 2", "Jo, due March 5", "needs_review", "Needs your review", 1], ["Fix the old checkout code", "Sam, team only", "in_progress", "In progress", 0], ["Colors and lettering", "Jo, finished", "done", "Done", 1], ["Talk about next month’s budget", "Lin, team only", "", "Received", 0]];
  const tm = $("#tm"), cm = $("#cm");
  items.forEach(([t, s, k, label, on]) => {
    const a = document.createElement("li"), b = document.createElement("li");
    a.innerHTML = `<span><b>${t}</b><small>${s}</small></span><button type="button" class="sw" role="switch" aria-label="Show “${t}” to the client"></button>`;
    b.innerHTML = `<div><p>${t}<span class="st ${k}">${label}</span></p></div>`;
    const set = (v) => { a.classList.toggle("off", !v); b.classList.toggle("off", !v); b.inert = !v; $(".sw", a).setAttribute("aria-checked", !!v); on = v; };
    $(".sw", a).addEventListener("click", () => set(!on));
    set(on);
    tm.append(a); cm.append(b);
  });
}

// ---- Line drawings: loaded when one is about to be seen, resting while motion is paused ----
{
  const live = new Set();
  let kit, styled = false;
  const io = new IntersectionObserver((entries) => entries.forEach(async (e) => {
    if (!e.isIntersecting) return;
    io.unobserve(e.target);
    kit ??= Promise.all([import("./figures/figures.js"), import("./figures/hairline.js")]);
    const [{ default: FIGS }, { default: HL }] = await kit, stage = e.target, fig = FIGS[stage.dataset.hairline];
    if (!styled) { HL.inject(document); styled = true; }
    fig.mount({ stage, svg: HL.mk("svg", { viewBox: "0 0 400 320", focusable: "false" }, stage), read: { textContent: "" } }, fig.range[1]);
    const h = { play: () => { h.tour ??= HL.tour(stage, fig.tour); }, rest: () => { h.tour?.stop(); h.tour = null; } };
    live.add(h);
    if (!paused) h.play();
  }), { rootMargin: "300px 0px" });
  $$("[data-hairline]").forEach((el) => io.observe(el));
  onPause.push(() => live.forEach((h) => (paused ? h.rest() : h.play())));
}

// ---- One button pauses everything that moves by itself ----
{
  const b = $("#pause"), set = (v) => {
    paused = v;
    document.body.classList.toggle("still", v);
    b.innerHTML = icon(v ? "play" : "pause");
    b.setAttribute("aria-label", v ? "Play motion" : "Pause motion");
    b.title = v ? "Play motion" : "Pause motion";
    onPause.forEach((f) => f());
  };
  b.addEventListener("click", () => set(!paused));
  calm.addEventListener("change", () => set(calm.matches));
  if (paused) set(true);
}
$(".mm div").addEventListener("click", () => $(".mm").removeAttribute("open"));
