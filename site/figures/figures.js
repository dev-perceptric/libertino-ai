// Ocelot's own line figures, drawn for this site on the Hairline engine (hairline.js, MIT). Loaded only when one is about
// to be seen (Figure.tsx).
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
/** Chairs: a long table with its chairs tucked in, but for one: the open seat. The chair under the pointer rolls out. */
const N = 4, L = 152, PITCH = 38, SEAT = 24, REST = 2;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.5);
  fit(C, [[-8, -26, 0], [L + 8, 98, 0], [L, -20, 46], [0, 98, 0], [0, -26, 46]], 200, 166);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let out = value, act = -1;
  const cx = (i) => 19 + i * PITCH;
  const chair = (parent) => ({ g: mk("g", {}, parent), p: [] });
  const make = (parent) => { const c = chair(parent); for (let k = 0; k < 4; k++) c.p.push(solid(c.g)); return c; };
  const draw = (c, x, y, back) => {
    put(c.p[0], disc(P, front, x, y, 8.5, 0, 2, 1.2));
    put(c.p[1], box(P, front, x - 1.8, y - 1.8, x + 1.8, y + 1.8, 2, 15, 1.7, 0.7));
    put(c.p[2], box(P, front, x - 12, y - 11, x + 12, y + 11, 15, 19.5, 6, 1.6));
    const b = panel(P, x - 11, x + 11, 23, 46, back ? y - 12 : y + 9, back ? y - 9 : y + 12, 6);
    put(c.p[3], b);
  };
  for (let i = 0; i < N; i++) draw(make(g), cx(i), -13, true);
  for (const x of [26, L - 26]) { put(solid(g), box(P, front, x - 9, 10, x + 9, 34, 0, 2, 3, 1)); put(solid(g), box(P, front, x - 3, 18, x + 3, 26, 2, 25, 2, 0.9)); }
  put(solid(g), box(P, front, 0, 0, L, 44, 25, 29, 9, 1.8));
  for (let i = 0; i < N; i++) {
    put(solid(g), box(P, front, cx(i) - 9, 24, cx(i) + 9, 37, 29, 29.9, 1.4, 1));
    mk("path", { class: "nf lo", d: [28, 31, 34].map((y) => seg(P(cx(i) - 6, y, 29.9), P(cx(i) + (y === 34 ? 1 : 6), y, 29.9))).join("") }, g);
  }
  const near = Array.from({ length: N }, (_, i) => ({ c: make(g), t: tween(i === REST ? out : 0), was: NaN }));
  const aim = () => {
    const now = performance.now(), a = act < 0 ? REST : act;
    near.forEach((n, i) => {
      tset(n.t, i === a ? out : 0, now, Math.abs(i - a) * 45);
      n.c.p[2].sil.classList.toggle("hi", i === a); n.c.p[3].sil.classList.toggle("hi", i === a);
    });
    read.textContent = act < 0 ? "rest" : `seat ${act + 1}`;
  };
  aim();
  return live(stage, svg, (_dt, now) => {
    let m = false;
    near.forEach((n, i) => { const v = tval(n.t, now); if (v !== n.was) { n.was = v; draw(n.c, cx(i), 57 + v, false); } if (!tdone(n.t, now)) m = true; });
    return m;
  }, (p) => { const i = clamp(Math.floor(unproj(C, p[0], p[1], SEAT)[0] / PITCH), 0, N - 1); if (i !== act) { act = i; aim(); } }, () => { act = -1; aim(); }, (v) => { out = v; aim(); });
}
hairline({ name: "chairs", means: "A long table with one chair pulled out: the open seat. The chair under the pointer rolls out.", rules: [1, 2, 5, 8], range: [14, 24, 32], tour: [[120, 160], [240, 230], [160, 190], null], mount });
}
{
/** Block: a few streets of company buildings. The one under the pointer lifts off its lot with its windows lit. */
const CELL = 34, N = 4, EXT = N * CELL;
/* per lot: tiers of [inset, height]; an empty list is a small park */
const LOTS = [
  [[[4, 30]], [[4, 52], [9, 66]], [[5, 24]], [[4, 38]]],
  [[[4, 44]], [[5, 20]], [[4, 34], [8, 42]], []],
  [[[6, 18]], [[4, 58], [8, 72], [12, 80]], [[5, 16]], [[4, 26]]],
  [[[4, 36]], [], [[4, 22]], [[5, 12]]],
];
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.46);
  fit(C, [[-5, -5, -5], [EXT + 5, EXT + 5, -5], [EXT + 5, -5, 0], [-5, EXT + 5, 0], [0, 0, 70]], 200, 168);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg), all = [];
  let up = value, act = null;
  put(solid(g), box(P, front, -5, -5, EXT + 5, EXT + 5, -5, 0, 9, 2.2));
  for (let s = 0; s <= 2 * (N - 1); s++) for (let i = 0; i < N; i++) {
    const j = s - i; if (j < 0 || j >= N) continue;
    const x = i * CELL, y = j * CELL, tiers = LOTS[j][i];
    if (!tiers.length) {
      put(solid(g), box(P, front, x + 4, y + 4, x + CELL - 4, y + CELL - 4, 0, 1, 6, 1.6));
      for (const [a, b, r] of [[12, 13, 5], [22, 22, 6.5]]) { put(solid(g), disc(P, front, x + a, y + b, 1.1, 1, 6, 0.4)); put(solid(g), disc(P, front, x + a, y + b, r, 6, 15, 1.4)); }
      continue;
    }
    const lot = mk("path", { class: "nf dash", d: poly(ringAt(P, rrect(x + 4, y + 4, x + CELL - 4, y + CELL - 4, 3), 0)) }, g);
    const parts = tiers.map(() => ({ el: solid(g), win: null })), box0 = mk("g", {}, g);
    parts.forEach((p) => { box0.appendChild(p.el.g); p.win = mk("path", { class: "nf lo" }, p.el.g); });
    const b = { x, y, tiers, parts, lot, t: tween(0), was: NaN, id: all.length + 1 };
    b.hull = hull(tiers.flatMap(([n], k) => { const r = rrect(x + n, y + n, x + CELL - n, y + CELL - n, 2), z = k ? tiers[k - 1][1] : 0; return ringAt(P, r, z).concat(ringAt(P, r, tiers[k][1])); }));
    all.push(b);
  }
  const draw = (b, z) => b.tiers.forEach(([n, h], k) => {
    const z0 = (k ? b.tiers[k - 1][1] : 0) + z, x0 = b.x + n, y0 = b.y + n, x1 = b.x + CELL - n, y1 = b.y + CELL - n, w = [];
    put(b.parts[k].el, box(P, front, x0, y0, x1, y1, z0, h + z, 2, 1));
    for (let v = z0 + 5; v < h + z - 5; v += 8) for (let u = 5; u <= x1 - x0 - 4; u += 5.4) { w.push(seg(P(x0 + u, y1, v), P(x0 + u, y1, v + 3)), seg(P(x1, y0 + u, v), P(x1, y0 + u, v + 3))); }
    b.parts[k].win.setAttribute("d", w.join(""));
  });
  const tall = all.reduce((a, b) => (b.tiers.at(-1)[1] > a.tiers.at(-1)[1] ? b : a));
  const aim = () => {
    const now = performance.now(), a = act || tall;
    all.forEach((b) => {
      const on = b === a;
      tset(b.t, on ? (act ? up : up * 0.35) : 0, now, 0);
      b.parts.forEach((p) => { p.el.sil.classList.toggle("hi", on); p.win.classList.toggle("hi", on); p.win.classList.toggle("lo", !on); });
    });
    read.textContent = act ? `lot ${act.id}` : "rest";
  };
  aim();
  return live(stage, svg, (_dt, now) => {
    let m = false;
    for (const b of all) { const v = tval(b.t, now); if (v !== b.was) { b.was = v; draw(b, v); } if (!tdone(b.t, now)) m = true; }
    return m;
  }, (p) => { const f = all.filter((b) => within(p, b.hull)).pop() || act; if (f !== act) { act = f; aim(); } }, () => { act = null; aim(); }, (v) => { up = v; aim(); });
}
hairline({ name: "block", means: "A few streets of companies. The building under the pointer lifts off its lot with its windows lit.", rules: [1, 4, 5, 6], range: [8, 16, 26], tour: [[120, 150], [220, 130], [250, 200], null], mount });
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
/** Domino: a row of nine. The pointer sets how far the fall has run: one small push does the rest. */
const N = 9, G = 14, T = 4.4, H = 36, DEEP = 24, FLAT = 71;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.9);
  fit(C, [[-12, -10, -4], [168, DEEP + 10, -4], [168, -10, 0], [-12, DEEP + 10, 0], [0, 0, H]], 200, 168);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg), row = mk("g", {});
  let wave = value, over = false, order = "";
  put(solid(g), box(P, front, -12, -10, 168, DEEP + 10, -4, 0, 9, 2));
  g.appendChild(row);
  const items = Array.from({ length: N }, () => { const el = solid(row); return { el, face: mk("path", { class: "nf" }, el.g), pips: [0, 1, 2].map(() => mk("circle", { r: 1.9, class: "dot m" }, el.g)), was: NaN }; });
  const f = spring(3.6, { eps: 0.004 });
  const smooth = (u) => { const s = clamp(u, 0, 1); return s * s * (3 - 2 * s); };
  const o = fillet([[0, 0], [T, 0], [T, H], [0, H]], [0.8, 0.8, 1.4, 1.4], 3), inr = fillet([[1.2, 1.4], [T - 1.2, 1.4], [T - 1.2, H - 1.4], [1.2, H - 1.4]], [0.5, 0.5, 0.5, 0.5], 2);
  return live(stage, svg, (dt) => {
    const m = stepS(f, dt), th = items.map((_, i) => (i === N - 1 ? 86 : FLAT) * smooth((f.x - i) / wave));
    items.forEach((d, i) => {
      if (th[i] === d.was) return;
      d.was = th[i];
      const s = Math.sin(rad(th[i])), c = Math.cos(rad(th[i])), at = (u, y, v) => P(i * G + T + (u - T) * c + v * s, y, v * c - (u - T) * s), up = th[i] < 50;
      d.el.sil.setAttribute("d", poly(hull(o.map(([u, v]) => at(u, 0, v)).concat(o.map(([u, v]) => at(u, DEEP, v))))));
      d.el.cr.setAttribute("d", poly(inr.map(([u, v]) => at(u, DEEP, v))));
      d.face.setAttribute("d", up ? seg(at(T, 4, H / 2), at(T, DEEP - 4, H / 2)) : seg(at(0, 3, H - 3), at(0, DEEP - 3, H - 3)));
      d.pips.forEach((e, k) => { const lone = k === 0; place(e, at(T, lone ? DEEP / 2 : k === 1 ? 7 : DEEP - 7, lone ? H * 0.75 : H * 0.25)); e.classList.toggle("off", !up); e.setAttribute("r", up ? 1.9 : 0); });
    });
    const down = th.filter((v) => v > 50.8).length, seq = items.map((_, i) => (i < down ? down - 1 - i : i)), sig = seq.join();
    if (sig !== order) { order = sig; seq.forEach((i) => row.appendChild(items[i].el.g)); }
    const lead = clamp(Math.round(f.t - 1), 0, N - 1);
    items.forEach((d, i) => d.el.sil.classList.toggle("hi", i === lead));
    read.textContent = over ? `step ${lead + 1}` : "rest";
    return m;
  }, (p) => { over = true; f.t = clamp(unproj(C, p[0], p[1], 10)[0] / G + 1, 0, N + 3); }, () => { over = false; f.t = 3.6; }, (v) => { wave = v; });
}
hairline({ name: "domino", means: "A row of dominoes: the pointer sets how far the fall has run, and each one starts the next.", rules: [2, 5, 6, 8], range: [2.2, 3, 4.2], tour: [[120, 120], [200, 170], [320, 240], null], mount });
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
/** Bricks: a baseboard with room for one more. As the pointer nears, the loose brick comes down and clicks into place. */
const U = 17, A = 6 * U, B = 4 * U, BASE = 5, HB = 17;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.9);
  fit(C, [[-2, -2, -2], [A + 2, B + 2, -2], [A + 2, -2, 0], [-2, B + 2, 0], [0, 0, 56]], 200, 166);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let high = value, over = false, was = NaN;
  const pegs = (parent, x, y, w, d) => { const o = []; for (let s = 0; s < w + d - 1; s++) for (let i = 0; i < w; i++) { const j = s - i; if (j >= 0 && j < d) o.push({ x: x + (i + 0.5) * U, y: y + (j + 0.5) * U, el: solid(parent) }); } return o; };
  const cap = (o, z) => o.forEach((q) => put(q.el, disc(P, front, q.x, q.y, 5, z, z + 3.4, 1.1)));
  put(solid(g), box(P, front, -2, -2, A + 2, B + 2, -2, BASE, 5, 1.6));
  cap(pegs(g, 0, 0, 6, 4), BASE);
  const brick = (x, y, w, d) => { const b = mk("g", {}, g), el = solid(b), pg = pegs(b, x, y, w, d); return (z) => { put(el, box(P, front, x + 0.5, y + 0.5, x + w * U - 0.5, y + d * U - 0.5, z, z + HB, 2.4, 1.2)); cap(pg, z + HB); return el; }; };
  brick(0, 0, 2, 2)(BASE); brick(0, 0, 2, 2)(BASE + HB); brick(4 * U, 0, 2, 2)(BASE);
  const loose = brick(2 * U, 2 * U, 4, 2), s = spring(0.7, { eps: 0.002 });
  return live(stage, svg, (dt) => {
    const m = stepS(s, dt);
    if (s.x !== was) { was = s.x; loose(BASE + high * clamp(s.x, 0, 1.2)).sil.classList.add("hi"); read.textContent = over ? (s.t < 0.05 ? "joined" : "open") : "rest"; }
    return m;
  }, (p) => { over = true; s.t = clamp((Math.hypot(p[0] - 215, (p[1] - 175) * 1.3) - 55) / 120, 0, 1); }, () => { over = false; s.t = 0.7; }, (v) => { high = v; was = NaN; });
}
hairline({ name: "bricks", means: "A baseboard with room for one more: as the pointer nears, the loose brick comes down and joins.", rules: [3, 5, 6, 9], range: [18, 30, 40], tour: [[60, 90], [215, 175], [350, 260], null], mount });
}
{
/** Bell: a counter bell. The nearer the pointer, the further its button sinks and the wider its rings travel. */
const R = 36;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.92);
  fit(C, [[-70, 70, 0], [70, -70, 0], [62, 62, 0], [0, 0, 62], [-62, -62, 0]], 200, 166);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let wide = value, over = false, was = NaN;
  const waves = [0, 1, 2].map((k) => mk("path", { class: k ? "nf lo" : "nf" }, g));
  put(solid(g), disc(P, front, 0, 0, 44, 0, 6, 1.8));
  const dome = Array.from({ length: 13 }, (_, k) => { const a = rad(k * 6.4); return ringAt(P, circ(R * Math.cos(a), 48), 8 + 30 * Math.sin(a)); });
  mk("path", { class: "sil hi", d: poly(hull(dome.flat())) }, g);
  mk("path", { class: "nf", d: open(ringAt(P, run(circ(R - 0.6, 64), front), 12)) }, g);
  mk("path", { class: "nf lo", d: open(Array.from({ length: 12 }, (_, k) => { const a = rad(18 + k * 4.6), t = rad(148); return P(R * 0.93 * Math.cos(a) * Math.cos(t), R * 0.93 * Math.cos(a) * Math.sin(t), 8 + 28 * Math.sin(a)); })) }, g);
  const stem = solid(g), cap = solid(g), s = spring(0.22, { eps: 0.002 });
  return live(stage, svg, (dt) => {
    const m = stepS(s, dt);
    if (s.x !== was) {
      was = s.x;
      const d = 7 * clamp(s.x, 0, 1);
      put(stem, disc(P, front, 0, 0, 3.2, 37, 48 - d, 0.8));
      put(cap, disc(P, front, 0, 0, 8.5, 47 - d, 52 - d, 1.5));
      waves.forEach((w, k) => w.setAttribute("d", poly(ringAt(P, circ(48 + (k + 1) * lerp(3, wide, clamp(s.x, 0, 1.1)), 72), 0))));
      read.textContent = over ? (s.t > 0.8 ? "ring" : "near") : "rest";
    }
    return m;
  }, (p) => { over = true; s.t = clamp(1.2 - Math.hypot(p[0] - 200, (p[1] - 110) * 1.2) / 150, 0, 1); }, () => { over = false; s.t = 0.22; }, (v) => { wide = v; was = NaN; });
}
hairline({ name: "bell", means: "A counter bell: the nearer the pointer, the further the button sinks and the wider its rings travel.", rules: [3, 5, 8, 9], range: [8, 13, 15], tour: [[90, 60], [200, 110], [320, 240], null], mount });
}
{
/** Drums: four stored drums of data. The pointer's height picks one, and the stack parts around it. */
const N = 4, R = 46, HT = 19, GAP = 2.4;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.72);
  fit(C, [[-46, 46, 0], [46, -46, 0], [38, 38, -4], [-38, -38, N * (HT + GAP) + 24]], 200, 166);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let part = value, act = -1;
  put(solid(g), disc(P, front, 0, 0, R + 8, -5, 0, 2));
  const d = Array.from({ length: N }, (_, i) => {
    const el = solid(g), hoop = mk("path", { class: "nf lo" }, el.g), dots = [0, 1, 2, 3].map((k) => mk("circle", { r: 2.1, class: "dot " + (k <= i ? "m" : "off") }, el.g));
    return { el, hoop, dots, z: tween(i * (HT + GAP) + (i === N - 1 ? 9 : 0)), was: NaN };
  });
  const mid = d.map((_, i) => P(R * 0.7, R * 0.7, i * (HT + GAP) + HT / 2)[1]);
  const aim = () => {
    const now = performance.now(), a = act < 0 ? N - 1 : act;
    d.forEach((q, i) => {
      const lift = act < 0 ? (i === N - 1 ? 9 : 0) : (i >= act && act > 0 ? part : 0) + (i > act ? part : 0);
      tset(q.z, i * (HT + GAP) + lift, now, Math.abs(i - a) * 40);
      q.el.sil.classList.toggle("hi", i === a);
    });
    read.textContent = act < 0 ? "rest" : `file ${act + 1}`;
  };
  aim();
  return live(stage, svg, (_dt, now) => {
    let m = false;
    d.forEach((q) => {
      const z = tval(q.z, now);
      if (!tdone(q.z, now)) m = true;
      if (z === q.was) return;
      q.was = z;
      put(q.el, disc(P, front, 0, 0, R, z, z + HT, 2.4));
      q.hoop.setAttribute("d", open(ringAt(P, run(circ(R, 72), front), z + 4.5)));
      q.dots.forEach((e, k) => { const a = rad(66 + k * 9); place(e, P(R * Math.cos(a), R * Math.sin(a), z + 11.5)); });
    });
    return m;
  }, (p) => { const i = mid.reduce((a, y, k) => (Math.abs(y - p[1]) < Math.abs(mid[a] - p[1]) ? k : a), 0); if (i !== act) { act = i; aim(); } }, () => { act = -1; aim(); }, (v) => { part = v; aim(); });
}
hairline({ name: "drums", means: "Four drums of stored data: the pointer's height picks one, and the stack parts around it.", rules: [1, 2, 5, 8], range: [5, 10, 13], tour: [[200, 110], [200, 230], [200, 170], null], mount });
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
/** Lot: four building plots, staked out and empty. The stakes near the pointer stand up. */
const CELL = 58, EXT = 2 * CELL;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.72);
  fit(C, [[-6, -6, -6], [EXT + 6, EXT + 6, -6], [EXT + 6, -6, 0], [-6, EXT + 6, 0], [0, 0, 28]], 200, 166);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg), pins = [];
  let reach = value, over = null;
  put(solid(g), box(P, front, -6, -6, EXT + 6, EXT + 6, -6, 0, 10, 2.2));
  const line = [];
  for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) line.push(mk("path", { class: "nf dash", d: poly(ringAt(P, rrect(i * CELL + 9, j * CELL + 9, (i + 1) * CELL - 9, (j + 1) * CELL - 9, 2), 0)) }, g));
  line[2].setAttribute("class", "sil hi");
  put(solid(g), box(P, front, 70, 72, 98, 88, 0, 5, 3, 1.2)); put(solid(g), box(P, front, 74, 73, 96, 86, 5, 10, 3, 1.2));
  const spots = [];
  for (const i of [0, 1]) for (const j of [0, 1]) for (const a of [9, CELL - 9]) for (const b of [9, CELL - 9]) spots.push([i * CELL + a, j * CELL + b, i, j]);
  spots.sort((p, q) => p[0] + p[1] - q[0] - q[1]).forEach(([x, y, i, j], n) => { const h = 7 + (i === 0 && j === 1 ? 9 : 0) + (n % 3) * 2; pins.push({ x, y, i, j, h, sp: spring(h, { eps: 0.03 }), el: solid(g), was: NaN }); });
  return live(stage, svg, (dt) => {
    let m = false;
    for (const p of pins) {
      p.sp.t = over ? 4 + 22 * clamp(1 - Math.hypot(p.x - over[0], p.y - over[1]) / reach, 0, 1) : p.h;
      if (stepS(p.sp, dt)) m = true;
      if (p.sp.x === p.was) continue;
      p.was = p.sp.x;
      put(p.el, box(P, front, p.x - 2, p.y - 2, p.x + 2, p.y + 2, 0, p.sp.x, 1.8, 0.8));
    }
    return m;
  }, (p) => {
    over = unproj(C, p[0], p[1], 0);
    const i = clamp(Math.floor(over[0] / CELL), 0, 1), j = clamp(Math.floor(over[1] / CELL), 0, 1);
    line.forEach((l, k) => l.setAttribute("class", k === j * 2 + i ? "sil hi" : "nf dash")); read.textContent = `plot ${j * 2 + i + 1} · 0`;
  }, () => { over = null; line.forEach((l, k) => l.setAttribute("class", k === 2 ? "sil hi" : "nf dash")); read.textContent = "rest"; }, (v) => { reach = v; });
}
hairline({ name: "lot", means: "Four building plots, staked out and still empty. The stakes near the pointer stand up.", rules: [1, 3, 5, 6], range: [40, 62, 90], tour: [[130, 170], [270, 170], [200, 220], null], mount });
}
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
/** Globe: a desk globe with a marker for each place. The pointer turns it, and the marker nearest the front lights up. */
const R = 44, CZ = 66;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.86);
  fit(C, [[-34, 34, 0], [34, -34, 0], [26, 26, 0], [0, 0, CZ + 58]], 200, 166);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg), o = P(0, 0, CZ), r = R * C.S;
  let turn = value, over = false, was = NaN;
  put(solid(g), disc(P, front, 0, 0, 26, 0, 5, 1.8));
  put(solid(g), disc(P, front, 0, 0, 4, 5, 22, 1));
  const arc = (q) => Array.from({ length: 41 }, (_, k) => { const a = rad(-68 + k * 4.4); return [o[0] + q * Math.cos(a), o[1] + q * Math.sin(a)]; });
  mk("path", { class: "sil", d: poly(arc(r + 13).concat(arc(r + 7).reverse())) }, g);
  mk("circle", { cx: r2(o[0]), cy: r2(o[1]), r: r2(r), class: "ball" }, g).style.cssText = "fill:var(--hl-plate);stroke:var(--hl-edge);stroke-width:var(--hl-sw);vector-effect:non-scaling-stroke";
  const grid = mk("path", { class: "nf lo" }, g);
  /* a point on the ball at a longitude and latitude, and how squarely it faces the viewer */
  const az = C.az, zf = Math.sqrt(1 - C.k * C.k);
  const at = (lon, lat) => { const c = Math.cos(rad(lat)), x = R * c * Math.cos(rad(lon)), y = R * c * Math.sin(rad(lon)), z = R * Math.sin(rad(lat)); return { q: P(x, y, z + CZ), f: ((x * Math.sin(az) + y * Math.cos(az)) * zf + z * C.k) / R }; };
  const runs = (pts) => { let d = "", cur = []; for (const p of pts) { if (p.f > 0.02) cur.push(p.q); else { d += open(cur); cur = []; } } return d + open(cur); };
  const spots = Array.from({ length: 30 }, (_, i) => ({ lon: (i * 137.5) % 360, lat: -48 + ((i * 53) % 112), el: mk("circle", { r: 4.6 }, g) }));
  spots.forEach((s) => { s.el.style.cssText = "stroke-width:var(--hl-sw);vector-effect:non-scaling-stroke"; });
  const s = spring(20, { eps: 0.05 });
  return live(stage, svg, (dt) => {
    const m = stepS(s, dt);
    if (s.x === was) return m;
    was = s.x;
    let d = "";
    for (let lon = 0; lon < 360; lon += 30) d += runs(Array.from({ length: 33 }, (_, k) => at(lon + s.x, -80 + k * 5)));
    for (const lat of [-40, 0, 40]) d += runs(Array.from({ length: 73 }, (_, k) => at(45 + 180 + k * 5, lat)));
    grid.setAttribute("d", d);
    let best = null;
    for (const p of spots) { const v = at(p.lon + s.x, p.lat); p.f = v.f; place(p.el, v.q); if (!best || v.f > best.f) best = p; }
    for (const p of spots) { p.el.setAttribute("r", p.f > 0.12 ? (p === best ? 9 : 4) : 0); p.el.setAttribute("class", p === best ? "sil hi pin" : "sil pin"); }
    if (g.lastChild !== best.el) g.appendChild(best.el);
    read.textContent = over ? "turning" : "rest";
    return m;
  }, (p) => { over = true; s.t = 20 + ((200 - p[0]) / 200) * turn; }, () => { over = false; s.t = 20; }, (v) => { turn = v; });
}
hairline({ name: "globe", means: "A desk globe with a marker for each place: the pointer turns it, and the front marker lights up.", rules: [3, 4, 5, 8], range: [60, 130, 200], tour: [[70, 130], [330, 150], [200, 150], null], mount });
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
/** Field: a market as a grid of companies. The ones near the pointer stand up, and the closest one lights up. */
const G = 5, PITCH = 25, EDGE = G * PITCH + 8;
function mount({ stage, svg, read }, value) {
  const C = Cam(45, 0.5, 1.72);
  fit(C, [[0, 0, -6], [EDGE, EDGE, -6], [EDGE, 0, 0], [0, EDGE, 0], [0, 0, 46]], 200, 166);
  const P = proj(C), front = facing(C), g = mk("g", {}, svg);
  let reach = value, over = null;
  put(solid(g), box(P, front, 0, 0, EDGE, EDGE, -6, 0, 10, 2.2));
  const at = (i) => 16.5 + i * PITCH, REST = [1, 3];
  const st = [];
  for (let i = 0; i < G; i++) for (let j = 0; j < G; j++) st.push({ i, j, x: at(i), y: at(j), h: 4 + ((i * 7 + j * 5) % 4) * 2 });
  st.sort((a, b) => a.x + a.y - b.x - b.y).forEach((s) => { s.el = solid(g); s.sp = spring(s.h, { eps: 0.04 }); s.was = NaN; });
  const mark = () => {
    let best = null, d0 = 1e9;
    for (const s of st) {
      const d = over ? Math.hypot(s.x - over[0], s.y - over[1]) : (s.i === REST[0] && s.j === REST[1] ? 0 : 1e4);
      s.sp.t = over ? s.h + 30 * clamp(1 - d / reach, 0, 1) : s.h + (d === 0 ? 24 : 0);
      if (d < d0) { d0 = d; best = s; }
    }
    st.forEach((s) => s.el.sil.classList.toggle("hi", s === best)); read.textContent = over ? "near" : "rest";
  };
  mark();
  return live(stage, svg, (dt) => {
    let m = false;
    for (const s of st) {
      if (stepS(s.sp, dt)) m = true;
      if (s.sp.x === s.was) continue;
      s.was = s.sp.x;
      put(s.el, box(P, front, s.x - 7.5, s.y - 7.5, s.x + 7.5, s.y + 7.5, 0, s.sp.x, 4, 1.6));
    }
    return m;
  }, (p) => { over = unproj(C, p[0], p[1], 0); mark(); }, () => { over = null; mark(); }, (v) => { reach = v; mark(); });
}
hairline({ name: "field", means: "A market as a grid of companies. The ones near the pointer stand up, and the closest one lights up.", rules: [1, 3, 5, 6], range: [34, 52, 70], tour: [[130, 190], [200, 150], [280, 190], [200, 230], null], mount });
}
}
export default FIGS;
