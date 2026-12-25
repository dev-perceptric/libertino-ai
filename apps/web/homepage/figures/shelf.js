/**
 * Shelf: ten books on a plank, one half out at rest. The book under the pointer slides off the shelf and its
 * neighbours follow a little, staggered outwards. The slider is the stagger, in ms.
 */
const { Cam, fit, proj, facing, rings, prism, rrect, seg, tween, tset, tval, tdone, disposer, mk, solid, put, pointer, register, clamp } = HL;
const BOOKS = [[11, 60], [8, 70], [14, 54], [10, 74], [9, 63], [13, 70], [8, 56], [12, 66], [10, 76]];
const D = 40, GAP = 1.2, PULL = [30, 7, 2], REST = 5, OUT = 15, LEAN = 13;

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  let stag = value, x = 0;
  const books = BOOKS.map(([w, h]) => { const b = { x, w, h, a: tween(0), drawn: null }; x += w + GAP; return b; });
  const lean = { x: x + 15, w: 10, h: 64, a: tween(0), drawn: null, tilt: LEAN };
  books.push(lean);
  const W = x + 32;

  const C = Cam(45, 0.5, 1.72);
  fit(C, [[-8, 0, -9], [W, D + 6, -9], [-8, D + 30, -9], [W, -4, 0], [0, 0, 62], [60, 0, 78], [W, 0, 66]], 200, 166);
  const P = proj(C), front = facing(C);
  const g = mk("g", {}, svg);
  const plank = rings(-8, -5, W, D + 6, 4, 1.4);
  put(solid(g), prism(P, front, plank[0], plank[1], -9, 0));

  const zero = P(0, 0, 0), one = P(0, 1, 0), step = [one[0] - zero[0], one[1] - zero[1]];
  for (const b of books) {
    const r = (b.tilt ?? 0) * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    // a leaning book turns about its foot
    const turn = (q) => ({ u: q.u * c - q.v * s, v: q.u * s + q.v * c, nu: q.nu * c - q.nv * s, nv: q.nu * s + q.nv * c });
    const ring = rrect(0, 0, b.w, b.h, 2, 5).map(turn), inner = rrect(1.1, 1.1, b.w - 1.1, b.h - 1.1, 1.2, 5).map(turn);
    b.el = solid(g);
    put(b.el, slab(P, ring, inner, b.x, 0, 0, D));
    // the raised bands across the spine
    const on = (u, v) => { const q = turn({ u, v, nu: 0, nv: 0 }); return P(b.x + q.u, D, q.v); };
    const bands = [0.16, 0.2, 0.78, 0.82].map((k) => seg(on(1.4, b.h * k), on(b.w - 1.4, b.h * k))).join("");
    mk("path", { d: bands, class: "nf lo" }, b.el.g);
    b.label = mk("path", { d: seg(on(b.w / 2, b.h * 0.36), on(b.w / 2, b.h * 0.62)), class: "nf" }, b.el.g);
  }

  const B = register(stage, (_dt, now) => {
    let m = false;
    for (const b of books) {
      const v = tval(b.a, now);
      if (v !== b.drawn) { b.drawn = v; b.el.g.setAttribute("transform", `translate(${(step[0] * v).toFixed(2)} ${(step[1] * v).toFixed(2)})`); }
      if (!tdone(b.a, now)) m = true;
    }
    return m;
  });
  bag.add(B.unregister);

  let act = null;
  function pick(a) {
    if (a === act) return;
    const now = performance.now(), from = a >= 0 ? a : act ?? REST;
    act = a;
    books.forEach((b, i) => {
      const d = Math.abs(i - a), to = a < 0 ? (i === REST ? OUT : 0) : PULL[d] ?? 0;
      tset(b.a, to, now, Math.abs(i - from) * stag);
      const lit = i === (a < 0 ? REST : a);
      b.el.sil.classList.toggle("hi", lit);
    });
    read.textContent = a < 0 ? "rest" : `book ${a + 1}`;
    B.wake();
  }
  // tested on the spines where they rest, which never move
  const onSpines = upright(P, D);
  const hit = (p) => {
    const [px, pz] = onSpines(p);
    if (px < -6 || px > W || pz < -20 || pz > 92) return -1;
    let best = 0;
    books.forEach((b, i) => { if (Math.abs(px - b.x - b.w / 2) < Math.abs(px - books[best].x - books[best].w / 2)) best = i; });
    return clamp(best, 0, books.length - 1);
  };
  bag.add(pointer(stage, { move: (p) => pick(hit(p)), leave: () => pick(-1) }));
  bag.add(() => svg.replaceChildren());
  pick(-1);
  return { set: (v) => { stag = v; }, destroy: bag.dispose };
}

hairline({
  name: "shelf",
  means: "A shelf of books, none of them off limits: the one you reach for slides out.",
  rules: [1, 2, 5, 8],
  range: [10, 45, 90],
  tour: [[118, 128], [190, 160], [262, 196], null],
  mount,
});
