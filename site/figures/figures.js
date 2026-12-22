// Libertino's line drawings, on the Hairline engine (hairline.js, MIT). home.js loads them when one is about to be seen.
// doors, layers, faders, reader, bubbles and tokens come from Ocelot's set; the rest were drawn for this page.
import HL from "./hairline.js";

const FIGS = {};
{
const hairline=(f)=>{FIGS[f.name]=f};
const { Cam, clamp, lerp, facing, fit, prism, proj, rings, rrect, circ, unproj, r2, spring, stepS, tween, tset, tval, tdone, flatDot, mk, place, pointer, put, register, disposer, solid, hull, poly, open, seg, ringAt, run, fillet, rad } = HL;
const box = (P, f, x0, y0, x1, y1, z0, z1, r = 2, b = 1) => { const [o, i] = rings(x0, y0, x1, y1, r, b); return prism(P, f, o, i, z0, z1); };
const move2 = (ring, x, y) => ring.map((q) => ({ u: q.u + x, v: q.v + y, nu: q.nu, nv: q.nv }));
const disc = (P, f, x, y, R, z0, z1, b = 1) => prism(P, f, move2(circ(R, 40), x, y), move2(circ(R - b, 40), x, y), z0, z1);
/** An upright rounded panel in the x-z plane, from y0 to y1, its face toward the viewer. */
const panel = (P, x0, x1, z0, z1, y0, y1, r) => {
  const o = rrect(x0, z0, x1, z1, r, 5), i = rrect(x0 + 1.6, z0 + 1.6, x1 - 1.6, z1 - 1.6, Math.max(0.4, r - 1.6), 5);
  return { sil: poly(hull(o.map((q) => P(q.u, y0, q.v)).concat(o.map((q) => P(q.u, y1, q.v))))), crease: poly(i.map((q) => P(q.u, y1, q.v))) };
};
const within = ([x, y], pg) => { let c = false; for (let i = 0, j = pg.length - 1; i < pg.length; j = i++) if ((pg[i][1] > y) !== (pg[j][1] > y) && x < ((pg[j][0] - pg[i][0]) * (y - pg[i][1])) / (pg[j][1] - pg[i][1]) + pg[i][0]) c = !c; return c; };
const live = (stage, svg, tick, move, leave, set) => {
  const bag = disposer(), B = register(stage, tick);
  bag.add(B.unregister);
  bag.add(pointer(stage, { move: (p) => { move(p); B.wake(); }, leave: () => { leave(); B.wake(); } }));
  bag.add(() => svg.replaceChildren());
  return { set: (v) => { set(v); B.wake(); }, destroy: bag.dispose };
};
{
/** Doors: four front doors on a step. The one under the pointer swings open; at rest, one is already ajar. */
const N = 4, PITCH = 36, WD = 22, HD = 46, Y1 = 14, REST = 1;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.72);
  fit(C, [[-6, 0, -5], [N * PITCH + 4, 58, -5], [N * PITCH + 4, 0, 0], [-6, 58, 0], [0, 6, HD + 6]], 200, 166);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let wide = value, act = -1;
  put(solid(g), box(P, front, -6, 0, N * PITCH + 4, 58, -5, 0, 9, 2));
  const X = (i) => 6 + i * PITCH;
  const d = Array.from({ length: N }, (_, i) => {
    const x = X(i), mat = solid(g), frame = solid(g);
    put(mat, box(P, front, x + 1, 30, x + WD - 1, 44, 0, 1.4, 2.4, 1.6));
    const f = panel(P, x - 4, x + WD + 4, 0, HD + 5, Y1 - 6, Y1, 4); f.crease = ""; put(frame, f);
    mk("path", { class: "nf", d: poly(rrect(x, 0.6, x + WD, HD, 2, 4).map((q) => P(q.u, Y1, q.v))) }, g);
    mk("path", { class: "nf lo", d: seg(P(x + 1, Y1 - 5, 0.8), P(x + WD - 1, Y1 - 5, 0.8)) }, g);
    const leaf = mk("g", {}, g);
    return { mat, edge: mk("path", { class: "sil" }, leaf), face: mk("path", { class: "sil" }, leaf), trim: mk("path", { class: "nf lo" }, leaf), knob: mk("circle", { r: 2.2, class: "dot" }, leaf), t: tween(i === REST ? wide * 0.5 : 0), was: NaN };
  });
  const rim = rrect(0, 0.8, WD, HD, 1.8, 4), tops = rrect(4, 25, WD - 4, HD - 5, 1.6, 4), low = rrect(4, 5, WD - 4, 20, 1.6, 4);
  const aim = () => {
    const now = performance.now(), a = act < 0 ? REST : act;
    d.forEach((q, i) => {
      tset(q.t, i === a ? (act < 0 ? wide * 0.5 : wide) : 0, now, Math.abs(i - a) * 45);
      for (const e of [q.edge, q.face, q.mat.sil]) e.classList.toggle("hi", i === a);
    });
    read.textContent = act < 0 ? "rest" : `door ${act + 1}`;
  };
  aim();
  return live(stage, svg, (_dt, now) => {
    let m = false;
    d.forEach((q, i) => {
      const th = tval(q.t, now);
      if (!tdone(q.t, now)) m = true;
      if (th === q.was) return;
      q.was = th;
      const c = Math.cos(rad(th)), s = Math.sin(rad(th)), at = (u, v, w = 0) => P(X(i) + u * c + w * s, Y1 + 0.6 + u * s - w * c, v);
      q.edge.setAttribute("d", poly(hull(rim.map((p) => at(p.u, p.v)).concat(rim.map((p) => at(p.u, p.v, 2.2))))));
      q.face.setAttribute("d", poly(rim.map((p) => at(p.u, p.v))));
      q.trim.setAttribute("d", poly(tops.map((p) => at(p.u, p.v))) + poly(low.map((p) => at(p.u, p.v))));
      place(q.knob, at(WD - 3, 22.5));
    });
    return m;
  }, (p) => {
    const xs = d.map((_, i) => P(X(i) + WD / 2, Y1, HD / 2)[0]), i = xs.reduce((a, x, k) => (Math.abs(x - p[0]) < Math.abs(xs[a] - p[0]) ? k : a), 0);
    if (i !== act) { act = i; aim(); }
  }, () => { act = -1; aim(); }, (v) => { wide = v; aim(); });
}
hairline({ name: "doors", means: "Four front doors on a step: the one under the pointer swings open.", rules: [1, 2, 5, 8], range: [40, 68, 82], tour: [[140, 130], [280, 190], [235, 170], null], mount });
}
{
/** Layers: a company's tools as five plates in a stack. The plate at the pointer's height lights up, and the ones above lift to show it. */
const N = 5, S = 104, HT = 9, GAP = 5;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.7);
  fit(C, [[0, 0, 0], [S, S, 0], [S, 0, 0], [0, S, 0], [0, 0, N * (HT + GAP) + 26]], 200, 166);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let lift = value, act = -1;
  const st = Array.from({ length: N }, (_, i) => ({ el: solid(g), sp: spring(i * (HT + GAP), { eps: 0.03 }), was: NaN }));
  const mid = st.map((_, i) => P(S, S, i * (HT + GAP) + HT / 2)[1] - 20);
  const mark = () => { const a = act < 0 ? 3 : act; st.forEach((s, i) => { s.sp.t = i * (HT + GAP) + (act >= 0 && i > act ? lift : 0); s.el.sil.classList.toggle("hi", i === a); }); read.textContent = act < 0 ? "rest" : `layer ${act + 1}`; };
  mark();
  return live(stage, svg, (dt) => {
    let m = false;
    st.forEach((s, i) => {
      if (stepS(s.sp, dt)) m = true;
      if (s.sp.x === s.was) return;
      s.was = s.sp.x;
      const k = i * 5;
      put(s.el, box(P, front, k, k, S - k, S - k, s.sp.x, s.sp.x + HT, 12, 2.4));
    });
    return m;
  }, (p) => { const i = mid.reduce((a, y, k) => (Math.abs(y - p[1]) < Math.abs(mid[a] - p[1]) ? k : a), 0); if (i !== act) { act = i; mark(); } }, () => { act = -1; mark(); }, (v) => { lift = v; mark(); });
}
hairline({ name: "layers", means: "Five plates in a stack, like the tools a company runs on. The one you point at lights up, and those above lift out of the way.", rules: [1, 2, 5, 8], range: [14, 24, 34], tour: [[200, 230], [200, 180], [200, 130], null], mount });
}
{
/** Faders: a small desk of six sliding filters. The one under the pointer follows it, and its neighbours lean the same way. */
const N = 6, PITCH = 19, W = N * PITCH + 10, D = 96, REST = [30, 62, 40, 70, 52, 26];
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.74);
  fit(C, [[0, 0, -6], [W, D, -6], [W, 0, 0], [0, D, 0], [0, 0, 24]], 200, 164);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let share = value, act = -1;
  const X = (i) => 14.5 + i * PITCH;
  put(solid(g), box(P, front, 0, 0, W, D, -6, 6, 9, 2));
  for (let i = 0; i < N; i++) {
    mk("path", { class: "nf", d: poly(ringAt(P, rrect(X(i) - 1.7, 12, X(i) + 1.7, D - 12, 1.7), 6)) }, g);
    mk("path", { class: "nf lo", d: [18, 33, 48, 63, 78].map((y) => seg(P(X(i) + 5, y, 6), P(X(i) + 8, y, 6))).join("") }, g);
  }
  const k = REST.map((y) => ({ sp: spring(y, { eps: 0.02 }), el: solid(g), was: NaN }));
  k.forEach((q) => { q.line = mk("path", { class: "nf" }, q.el.g); });
  const mark = () => { const a = act < 0 ? 3 : act; k.forEach((q, i) => { q.el.sil.classList.toggle("hi", i === a); q.line.classList.toggle("hi", i === a); }); read.textContent = act < 0 ? "rest" : `filter ${act + 1}`; };
  mark();
  return live(stage, svg, (dt) => {
    let m = false;
    k.forEach((q, i) => {
      if (stepS(q.sp, dt)) m = true;
      if (q.sp.x === q.was) return;
      const y = (q.was = q.sp.x);
      put(q.el, box(P, front, X(i) - 6, y - 9, X(i) + 6, y + 9, 7, 17, 3, 1.4));
      q.line.setAttribute("d", seg(P(X(i) - 4, y, 17), P(X(i) + 4, y, 17)));
    });
    return m;
  }, (p) => {
    const q = unproj(C, p[0], p[1], 6), y = clamp(q[1], 21, D - 21);
    act = clamp(Math.floor((q[0] - 5) / PITCH), 0, N - 1);
    k.forEach((e, i) => { const d = Math.abs(i - act); e.sp.t = d ? lerp(REST[i], y, share / d ** 1.5) : y; });
    mark();
  }, () => { act = -1; k.forEach((e, i) => { e.sp.t = REST[i]; }); mark(); }, (v) => { share = v; });
}
hairline({ name: "faders", means: "A desk of six sliding filters: one follows the pointer and its neighbours lean the same way.", rules: [1, 3, 5, 8], range: [0, 0.45, 0.8], tour: [[150, 130], [200, 190], [280, 170], null], mount });
}
{
/** Reader: a job post on a desk, and a reading bar that travels down it. The words worth keeping rise out of the page as the bar passes. */
const W = 112, D = 132, TOP = 3, LINES = [
  [[8, 62, 1]], [[8, 40], [45, 70]], [[8, 30], [35, 58, 1], [63, 102]], [[8, 90]], [[8, 22], [27, 66], [71, 100, 1]], [[8, 78]], [[8, 34, 1], [39, 96]], [[8, 54], [59, 86, 1]], [[8, 46]],
];
const Y = (i) => 14 + i * 13;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.68);
  fit(C, [[-9, -4, -3], [W + 9, D + 4, -3], [W + 9, -4, 0], [-9, D + 4, 0], [-9, 0, 46]], 200, 164);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let R = value, over = false;
  put(solid(g), box(P, front, -4, -4, W + 4, D + 4, -3, 0, 6, 1.6));
  put(solid(g), box(P, front, 0, 0, W, D, 0, TOP, 4, 1.4));
  const rows = LINES.map((parts, i) => {
    const row = mk("g", {}, g);
    return { row, bits: parts.map(([a, b, key]) => ({ a, b, key, y: Y(i), sp: spring(0, { eps: 0.03 }), el: solid(row), was: -1 })) };
  });
  const beam = mk("path", { class: "nf dash" }), gate = mk("g", {}, g), posts = [solid(gate), solid(gate), solid(gate)];
  const bar = spring(Y(2) + 2, { eps: 0.03 });
  let slot = -1, drawn = NaN;
  gate.before(beam);
  const all = rows.flatMap((r) => r.bits), keys = all.filter((b) => b.key);
  return live(stage, svg, (dt) => {
    let m = stepS(bar, dt);
    for (const b of all) {
      const d = Math.abs(b.y - bar.t);
      b.sp.t = b.key ? 24 * clamp(1 - d / R, 0, 1) + 3.4 : 1.1;
      if (stepS(b.sp, dt)) m = true;
      if (b.sp.x === b.was) continue;
      b.was = b.sp.x;
      put(b.el, box(P, front, b.a, b.y - (b.key ? 4.4 : 2.2), b.b, b.y + (b.key ? 4.4 : 2.2), TOP, TOP + Math.max(0.6, b.sp.x), b.key ? 3 : 2, b.key ? 1.2 : 0.8));
    }
    if (bar.x !== drawn) {
      drawn = bar.x;
      const y = bar.x, k = rows.filter((_, i) => Y(i) < y).length;
      put(posts[0], box(P, front, -9, y - 2.4, -4.4, y + 2.4, 0, 38, 1.6, 0.8));
      put(posts[1], box(P, front, W + 4.4, y - 2.4, W + 9, y + 2.4, 0, 38, 1.6, 0.8));
      put(posts[2], box(P, front, -9, y - 3.4, W + 9, y + 3.4, 38, 45, 2.4, 1.1));
      beam.setAttribute("d", seg(P(2, y, TOP), P(W - 2, y, TOP)));
      if (k !== slot) { slot = k; if (k) rows[k - 1].row.after(beam, gate); else rows[0].row.before(beam, gate); }
      const best = keys.reduce((a, b) => (Math.abs(b.y - bar.t) < Math.abs(a.y - bar.t) ? b : a));
      keys.forEach((b) => b.el.sil.classList.toggle("hi", b === best));
      read.textContent = over ? `line ${LINES.findIndex((_, i) => Y(i) === best.y) + 1}` : "rest";
    }
    return m;
  }, (p) => { over = true; bar.t = clamp(unproj(C, p[0], p[1], TOP)[1], 6, D - 6); }, () => { over = false; bar.t = Y(2) + 2; }, (v) => { R = v; });
}
hairline({ name: "reader", means: "A reading bar passes down a job post, and the words worth keeping rise off the page.", rules: [1, 3, 5, 6], range: [16, 26, 42], tour: [[262, 100], [196, 140], [140, 190], null], mount });
}
{
/** Bubbles: a question and its answer. As the pointer nears, the answer slides out from behind the question. */
const W = 78, H = 46;
const shape = (flip) => {
  const t = flip ? [[W - 26, 10], [W - 12, 0], [W - 12, 10]] : [[12, 10], [12, 0], [26, 10]];
  return fillet([[0, 10], ...t, [W, 10], [W, 10 + H], [0, 10 + H]], [8, 1.4, 1.4, 1.4, 8, 8, 8], 5);
};
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.82);
  fit(C, [[-14, -18, -4], [104, 46, -4], [104, -18, 0], [-14, 46, 0], [0, 0, 82]], 200, 164);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let far = value, over = false;
  put(solid(g), box(P, front, -14, -18, 104, 46, -4, 0, 12, 2));
  const make = () => { const b = mk("g", {}, g); return { back: mk("path", { class: "sil" }, b), face: mk("path", { class: "sil" }, b), ln: mk("path", { class: "nf" }, b), g: b }; };
  const ans = make(), ask = make(), s = spring(0.28, { eps: 0.002 }), dots = [0, 1, 2].map(() => mk("circle", { r: 4, class: "dot m" }, ask.g));
  const A = shape(true), Q = shape(false);
  let was = NaN;
  const put2 = (o, pts, x, y, z) => { o.back.setAttribute("d", poly(pts.map(([u, v]) => P(u + x, y - 6, v + z)))); o.face.setAttribute("d", poly(pts.map(([u, v]) => P(u + x, y, v + z)))); };
  return live(stage, svg, (dt) => {
    const m = stepS(s, dt);
    if (s.x !== was) {
      was = s.x;
      const x = lerp(4, 24, s.x), z = lerp(2, far, s.x);
      put2(ans, A, x, 2, z);
      ans.ln.setAttribute("d", [46, 38, 30].map((v, k) => seg(P(x + 12, 2, v + z), P(x + [64, 58, 40][k], 2, v + z))).join(""));
      put2(ask, Q, -4 - 4 * s.x, 28, 2);
      dots.forEach((d, k) => { place(d, P(-4 - 4 * s.x + 24 + k * 15, 28, 35)); d.classList.toggle("m", k !== Math.round(s.x * 2)); });
      ans.face.classList.toggle("hi", true);
      read.textContent = over ? `reply ${Math.round(s.t * 100)}` : "rest";
    }
    return m;
  }, (p) => { over = true; s.t = clamp(1.15 - Math.hypot(p[0] - 200, (p[1] - 160) * 1.2) / 190, 0.1, 1); }, () => { over = false; s.t = 0.28; }, (v) => { far = v; was = NaN; });
}
hairline({ name: "bubbles", means: "A question and its answer: as the pointer nears, the answer rises out from behind the question.", rules: [3, 5, 6, 8], range: [14, 24, 32], tour: [[90, 80], [200, 160], [300, 220], null], mount });
}
{
/** Tokens: five stacks, each taller than the last. The chosen amount is bright; the stack under the pointer loosens to be counted. */
const COUNT = [1, 2, 4, 7, 10], PITCH = 29, R = 11.5, HT = 4.6, D = 34;
function mount({ stage, svg, read }, value) {
  const L = COUNT.length * PITCH + 6, C = Cam(45, 0.5, 1.86);
  fit(C, [[0, 0, -5], [L, D, -5], [L, 0, 0], [0, D, 0], [L - 18, D / 2, 74]], 200, 166);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let pick = Math.round(value), act = -1;
  const X = (i) => 17.5 + i * PITCH;
  put(solid(g), box(P, front, 0, 0, L, D, -5, 0, 9, 2));
  const st = COUNT.map((n, i) => ({ n, gap: spring(0.5, { eps: 0.01 }), was: NaN, els: Array.from({ length: n }, () => solid(g)), wob: Array.from({ length: n }, (_, k) => [Math.sin(k * 2.3 + i) * 0.9, Math.cos(k * 1.7 + i * 2) * 0.9]) }));
  const mark = () => { const a = act < 0 ? pick : act; st.forEach((s, i) => { s.gap.t = i === act ? 2.6 : 0.5; s.els.forEach((e) => e.sil.classList.toggle("hi", i === a)); }); read.textContent = act < 0 ? "rest" : `stack ${act + 1}`; };
  mark();
  return live(stage, svg, (dt) => {
    let m = false;
    st.forEach((s, i) => {
      if (stepS(s.gap, dt)) m = true;
      if (s.gap.x === s.was) return;
      s.was = s.gap.x;
      s.els.forEach((e, k) => { const z = k * (HT + s.gap.x); put(e, disc(P, front, X(i) + s.wob[k][0], D / 2 + s.wob[k][1], R, z, z + HT, 1.7)); });
    });
    return m;
  }, (p) => {
    const xs = st.map((_, i) => P(X(i), D / 2, 0)[0]), i = xs.reduce((a, x, k) => (Math.abs(x - p[0]) < Math.abs(xs[a] - p[0]) ? k : a), 0);
    if (i !== act) { act = i; mark(); }
  }, () => { act = -1; mark(); }, (v) => { pick = clamp(Math.round(v), 0, 4); mark(); });
}
hairline({ name: "tokens", means: "Five stacks of tokens, each taller than the last. The stack you choose lights up.", rules: [1, 4, 5, 8], range: [0, 2, 4], tour: [[110, 150], [200, 190], [290, 200], null], mount });
}
{
/** Board: a task board with three lanes. The bright card is picked up and set down in the lane under the pointer. */
const LW = 40, GAP = 6, D = 112, X = (i) => i * (LW + GAP), REST = 1, CARD = 28;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.62), W = 3 * LW + 2 * GAP;
  fit(C, [[-6, -6, -4], [W + 6, D + 6, -4], [W + 6, -6, 0], [-6, D + 6, 0], [0, 0, 26]], 200, 166);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let high = value, over = false, was = "";
  put(solid(g), box(P, front, -6, -6, W + 6, D + 6, -5, 0, 7, 2));
  [[1, 1], [1], [1, 1]].forEach((cards, i) => {
    put(solid(g), box(P, front, X(i), 0, X(i) + LW, D, 0, 2, 4, 1.4));
    put(solid(g), box(P, front, X(i) + 5, 5, X(i) + 24, 9, 2, 3, 1.5, 0.6));
    cards.forEach((_, k) => {
      const y = 14 + k * (CARD + 4);
      put(solid(g), box(P, front, X(i) + 4, y, X(i) + LW - 4, y + CARD, 2, 7, 3, 1.2));
      mk("path", { class: "nf lo", d: seg(P(X(i) + 9, y + 9, 7), P(X(i) + 30, y + 9, 7)) + seg(P(X(i) + 9, y + 17, 7), P(X(i) + 22, y + 17, 7)) }, g);
    });
  });
  const shade = mk("path", { class: "nf dash" }, g), card = solid(g), text = mk("path", { class: "nf on" }, g);
  card.sil.classList.add("hi");
  const s = spring(X(REST), { k: 70, c: 15, eps: 0.03 });
  return live(stage, svg, (dt) => {
    const m = stepS(s, dt), key = s.x.toFixed(2) + s.t;
    if (key !== was) {
      was = key;
      const x = s.x + 4, y = 14 + 2 * (CARD + 4), z = 2 + high * clamp(Math.abs(s.x - s.t) / 24, over ? 0.16 : 0.08, 1);
      put(card, box(P, front, x, y, x + LW - 8, y + CARD, z, z + 5, 3, 1.2));
      text.setAttribute("d", seg(P(x + 5, y + 9, z + 5), P(x + 26, y + 9, z + 5)) + seg(P(x + 5, y + 17, z + 5), P(x + 18, y + 17, z + 5)));
      shade.setAttribute("d", poly(rrect(x, y, x + LW - 8, y + CARD, 3, 4).map((q) => P(q.u, q.v, 2))));
      read.textContent = over ? "moving" : "rest";
    }
    return m;
  }, (p) => { over = true; s.t = X(clamp(Math.floor(unproj(C, p[0], p[1], 2)[0] / (LW + GAP)), 0, 2)); }, () => { over = false; s.t = X(REST); }, (v) => { high = v; was = ""; });
}
hairline({ name: "board", means: "A task board with three lanes: the bright card is picked up and set down in the lane under the pointer.", rules: [1, 2, 5, 8], range: [16, 26, 34], tour: [[110, 150], [200, 210], [290, 240], [200, 210], null], mount });
}
{
/** Stamp: a page and an approval stamp. As the pointer nears, the stamp comes down and leaves its mark. */
const W = 98, D = 118, SX = 62, SY = 78;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.7);
  fit(C, [[-8, -8, -4], [W + 8, D + 8, -4], [W + 8, -8, 0], [-8, D + 8, 0], [SX, SY, 84]], 200, 164);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let high = value, marked = false, was = NaN;
  put(solid(g), box(P, front, -8, -8, W + 8, D + 8, -5, 0, 8, 2));
  put(solid(g), box(P, front, 0, 0, W, D, 0, 3, 4, 1.4));
  put(solid(g), box(P, front, 10, 10, 46, 17, 3, 4.6, 2, 0.8));
  mk("path", { class: "nf lo", d: [[28, 82], [37, 70], [46, 30], [55, 26], [100, 40]].map(([y, x]) => seg(P(10, y, 3), P(x, y, 3))).join("") }, g);
  const ring = (R, z) => poly(ringAt(P, move2(circ(R, 48), SX, SY), z));
  const mark = mk("g", { style: "opacity:0;transition:opacity .4s" }, g);
  mk("path", { class: "nf ink", d: ring(19, 3) + ring(15.5, 3) }, mark);
  mk("path", { class: "nf ink", d: open([P(SX - 8, SY + 1, 3), P(SX - 1, SY + 7, 3), P(SX + 9, SY - 6, 3)]) }, mark);
  const drop = mk("path", { class: "nf dash" }, g), pad = solid(g), neck = solid(g), knob = solid(g), s = spring(1, { k: 90, c: 13, eps: 0.002 });
  pad.sil.classList.add("hi");
  return live(stage, svg, (dt) => {
    const m = stepS(s, dt);
    if (s.x !== was) {
      was = s.x;
      const z = 3.4 + high * Math.max(0, s.x);
      if (s.x < 0.06 && !marked) { marked = true; mark.style.opacity = 1; }
      put(pad, disc(P, front, SX, SY, 21, z, z + 8, 1.8));
      put(neck, disc(P, front, SX, SY, 6, z + 8, z + 21, 1));
      put(knob, disc(P, front, SX, SY, 11, z + 20, z + 29, 2.4));
      drop.setAttribute("d", ring(21, 3));
      read.textContent = s.t ? "rest" : "approved";
    }
    return m;
  }, (p) => { s.t = Math.hypot(p[0] - 200, (p[1] - 150) * 1.1) < 105 ? 0 : 1; }, () => { s.t = 1; }, (v) => { high = v; was = NaN; });
}
hairline({ name: "stamp", means: "A page and an approval stamp: as the pointer nears, the stamp comes down and leaves its mark.", rules: [3, 5, 8, 9], range: [28, 42, 50], tour: [[60, 60], [200, 150], [350, 60], null], mount });
}
{
/** Tray: an inbox tray. A new request drops in as the pointer comes down, and the ones below it settle. */
const W = 116, D = 88, T = 5;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.7);
  fit(C, [[-4, -4, 0], [W + 4, D + 4, 0], [W + 4, -4, 0], [-4, D + 4, 0], [4, 4, 74]], 200, 166);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let high = value, over = false, was = NaN;
  put(solid(g), box(P, front, 0, 0, W, D, 0, 4, 6, 1.8));
  put(solid(g), box(P, front, 0, 0, W, T, 4, 26, 2.2, 1));
  put(solid(g), box(P, front, 0, 0, T, D, 4, 26, 2.2, 1));
  [[9, 8], [12, 10], [8, 9]].forEach(([x, y], i) => put(solid(g), box(P, front, x, y, x + 94, y + 68, 4 + i * 3.4, 6.6 + i * 3.4, 3, 1.2)));
  const sheet = solid(g), text = mk("path", { class: "nf on" }, g);
  sheet.sil.classList.add("hi");
  put(solid(g), box(P, front, W - T, 0, W, D, 4, 15, 2.2, 1));
  put(solid(g), box(P, front, 0, D - T, W, D, 4, 15, 2.2, 1));
  const s = spring(0.6, { k: 80, c: 14, eps: 0.002 });
  return live(stage, svg, (dt) => {
    const m = stepS(s, dt);
    if (s.x !== was) {
      was = s.x;
      const z = 14.4 + high * Math.max(0, s.x), x = 10 + 3 * s.x, y = 9 - 2 * s.x;
      put(sheet, box(P, front, x, y, x + 94, y + 68, z, z + 2.8, 3, 1.2));
      text.setAttribute("d", [[14, 40], [26, 76], [36, 66], [46, 72]].map(([v, u]) => seg(P(x + 12, y + v, z + 2.8), P(x + 12 + u, y + v, z + 2.8))).join(""));
      read.textContent = over ? (s.t < 0.2 ? "in" : "falling") : "rest";
    }
    return m;
  }, (p) => { over = true; s.t = clamp(1 - (p[1] - 60) / 130, 0, 1); }, () => { over = false; s.t = 0.6; }, (v) => { high = v; was = NaN; });
}
hairline({ name: "tray", means: "An inbox tray: a new request drops in as the pointer comes down.", rules: [3, 5, 6, 8], range: [34, 46, 56], tour: [[200, 50], [200, 190], [220, 100], null], mount });
}
{
/** Receipt: a small printer. The paper rises with the pointer, and the total is the bright line on it. */
const W = 92, D = 66, H = 30, PX0 = 14, PX1 = 78, PY = 30;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.74);
  fit(C, [[-8, -8, -4], [W + 8, D + 8, -4], [W + 8, -8, 0], [-8, D + 8, 0], [PX0, PY, H + 84]], 200, 164);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let far = value, over = false, was = NaN;
  put(solid(g), box(P, front, -8, -8, W + 8, D + 8, -5, 0, 8, 2));
  put(solid(g), box(P, front, 0, 0, W, D, 0, H, 8, 2.4));
  put(solid(g), box(P, front, 8, PY - 5, W - 8, PY + 6, H, H + 1.6, 3, 1));
  const paper = solid(g), text = mk("path", { class: "nf lo" }, g), total = solid(g);
  total.sil.classList.add("hi");
  put(solid(g), box(P, front, 8, PY + 1.4, W - 8, PY + 6, H, H + 4, 1.6, 0.8));
  put(solid(g), disc(P, front, W - 18, D - 14, 6, H, H + 3, 1.2));
  const s = spring(0.7, { eps: 0.002 });
  return live(stage, svg, (dt) => {
    const m = stepS(s, dt);
    if (s.x !== was) {
      was = s.x;
      const top = H + 26 + far * clamp(s.x, 0, 1.05), clip = (z) => z > H + 7;
      put(paper, panel(P, PX0, PX1, H, top, PY - 1.4, PY, 2.4));
      text.setAttribute("d", [[9, 30], [21, 50], [29, 44], [37, 52]].filter(([d]) => clip(top - d)).map(([d, u]) => seg(P(PX0 + 7, PY, top - d), P(PX0 + 7 + u, PY, top - d))).join(""));
      const z = top - 52, on = z > H + 7;
      total.g.style.opacity = on ? 1 : 0;
      put(total, panel(P, PX0 + 6, PX1 - 6, z, z + 8, PY, PY + 2.4, 1.6));
      read.textContent = over ? "printing" : "rest";
    }
    return m;
  }, (p) => { over = true; s.t = clamp(1 - (p[1] - 60) / 170, 0, 1); }, () => { over = false; s.t = 0.7; }, (v) => { far = v; was = NaN; });
}
hairline({ name: "receipt", means: "A small printer: the paper rises with the pointer, and the total is the bright line on it.", rules: [3, 5, 6, 8], range: [40, 54, 58], tour: [[200, 220], [200, 60], [260, 150], null], mount });
}
{
/** Cycle: a round track of pegs, one for each day of a sprint. The day under the pointer stands tallest. */
const N = 10, R = 52;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.72);
  fit(C, [[-72, 72, 0], [72, -72, 0], [66, 66, -4], [-66, -66, 0], [-36, -36, 40]], 200, 168);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let high = value, act = 2;
  put(solid(g), disc(P, front, 0, 0, 72, -5, 0, 2.4));
  mk("path", { class: "nf lo", d: poly(ringAt(P, circ(R, 72), 0)) }, g);
  put(solid(g), disc(P, front, 0, 0, 24, 0, 5, 2));
  const pegs = Array.from({ length: N }, (_, i) => { const a = rad(-135 + (360 / N) * i); return { i, x: R * Math.cos(a), y: R * Math.sin(a), s: spring(4, { eps: 0.03 }), was: NaN }; });
  pegs.slice().sort((a, b) => a.x + a.y - b.x - b.y).forEach((q) => { q.el = solid(g); });
  const aim = () => pegs.forEach((q) => { q.s.t = q.i === act ? high : q.i < act ? high * 0.42 : 4; q.el.sil.classList.toggle("hi", q.i === act); });
  aim();
  return live(stage, svg, (dt) => {
    let m = false;
    for (const q of pegs) {
      if (stepS(q.s, dt)) m = true;
      if (q.s.x === q.was) continue;
      q.was = q.s.x;
      put(q.el, disc(P, front, q.x, q.y, 10.5, 0, Math.max(2, q.s.x), 1.6));
    }
    read.textContent = `day ${act + 1}`;
    return m;
  }, (p) => {
    const [x, y] = unproj(C, p[0], p[1], 0), i = pegs.reduce((a, q) => (Math.hypot(q.x - x, q.y - y) < Math.hypot(pegs[a].x - x, pegs[a].y - y) ? q.i : a), 0);
    if (i !== act) { act = i; aim(); }
  }, () => { act = 2; aim(); }, (v) => { high = v; aim(); });
}
hairline({ name: "cycle", means: "A round track of pegs, one for each day of a sprint: the day under the pointer stands tallest.", rules: [1, 4, 5, 8], range: [22, 34, 42], tour: [[200, 90], [300, 160], [200, 230], [100, 160], null], mount });
}
}
export default FIGS;
