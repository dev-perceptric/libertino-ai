/**
 * Letter: an envelope standing open with its letter half out and a seal waiting in front. Moving across slides the
 * letter in, folds the flap and lands the seal. The slider is how far the letter stands out at rest.
 */
const { Cam, fit, proj, facing, rings, prism, rrect, circ, poly, seg, fillet, spring, stepS, disposer, mk, solid, put, pointer, register, clamp, lerp } = HL;
const W = 108, H = 66, FL = 44, SEAL = 9;

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  let out = value;
  const C = Cam(45, 0.5, 1.6);
  fit(C, [[-14, -16, -7], [W + 14, 24, -7], [-14, 24, -7], [W + 14, -16, 0], [0, 0, H + 42], [W, 0, H], [W / 2, 60, 22]], 200, 166);
  const P = proj(C), front = facing(C);
  const g = mk("g", {}, svg);
  const foot = rings(-14, -16, W + 14, 24, 6, 1.6);
  put(solid(g), prism(P, front, foot[0], foot[1], -7, 0));

  const face = (pts, y, cls, parent) => mk("path", { d: poly(pts.map(([x, z]) => P(x, y, z))), class: cls }, parent);
  // back to front: the flap while it is open, the back, the letter, the pocket, the flap once it folds over, the seal
  const flapBehind = mk("g", {}, g);
  put(solid(g), slab(P, rrect(0, 0, W, H, 4, 6), rrect(1.4, 1.4, W - 1.4, H - 1.4, 3, 6), 0, 0, -5, 0));
  const letter = mk("g", {}, g);
  face(fillet([[7, 4], [W - 7, 4], [W - 7, H - 4], [7, H - 4]], [2, 2, 3, 3]), 1, "sil", letter);
  mk("path", { class: "nf lo", d: [12, 19, 26, 33, 40].map((v, i) => seg(P(15, 1, H - v), P(W - [48, 15, 22, 15, 38][i], 1, H - v))).join("") }, letter);
  const pocket = fillet([[0, 0], [W, 0], [W, H], [W / 2, H * 0.4], [0, H]], [4, 4, 1.5, 5, 1.5]);
  face(pocket, 3, "sil", g);
  mk("path", { class: "nf lo", d: seg(P(3, 3, 3), P(W / 2 - 7, 3, H * 0.4 - 4)) + seg(P(W - 3, 3, 3), P(W / 2 + 7, 3, H * 0.4 - 4)) }, g);
  const flapFront = mk("g", {}, g);
  const flap = mk("path", { class: "sil" }, flapBehind), fold = mk("path", { class: "nf lo" }, flapBehind);
  const guide = mk("path", { class: "nf lo dash" }, g);
  const wax = solid(g), stamp = mk("path", { class: "nf lo" }, wax.g);

  const FLAP = fillet([[0, 0], [W, 0], [W / 2 + 5, FL], [W / 2 - 5, FL]], [1.5, 1.5, 6, 6]);
  const LINE = [[10, 3], [W / 2, FL - 6], [W - 10, 3]];
  const zero = P(0, 0, 0), up = P(0, 0, 1);
  const part = (k, a, b) => { const t = clamp((k - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  let drawn = NaN, inFront = false;

  function draw(k) {
    if (k === drawn) return;
    drawn = k;
    const lift = lerp(out, 0, part(k, 0, 0.5));
    letter.setAttribute("transform", `translate(0 ${((up[1] - zero[1]) * lift).toFixed(2)})`);
    // the flap turns about the top edge: 160 degrees open, 0 folded down over the pocket
    const th = lerp(160, 0, part(k, 0.3, 0.8)) * Math.PI / 180;
    const at = ([x, v]) => P(x, 3.4 + v * Math.sin(th), H - v * Math.cos(th));
    flap.setAttribute("d", poly(FLAP.map(at)));
    fold.setAttribute("d", HL.open(LINE.map(at)));
    const over = th < Math.PI * 0.55;
    if (over !== inFront) { inFront = over; (over ? flapFront : flapBehind).append(flap, fold); }
    // the seal comes straight in, along the dashed line, and lands on the flap's tip
    const y = lerp(52, 4, part(k, 0.55, 1)), z = H - FL + 6;
    put(wax, slab(P, circ(SEAL, 32), circ(SEAL - 1.6, 32), W / 2, z, y, y + 3.4));
    stamp.setAttribute("d", poly(circ(SEAL - 4, 24).map((q) => P(W / 2 + q.u, y + 3.4, z + q.v))));
    guide.setAttribute("d", y > 8 ? seg(P(W / 2, 5, z), P(W / 2, y, z)) : "");
  }

  const k = spring(0);
  const B = register(stage, (dt) => { const m = stepS(k, dt); draw(k.x); return m; });
  bag.add(B.unregister);
  const go = (t, text) => { k.t = t; read.textContent = text; B.wake(); };
  bag.add(pointer(stage, {
    move: ([x]) => { const t = clamp((x - 110) / 150, 0, 1); go(t, t > 0.95 ? "sealed" : `${Math.round(t * 100)}%`); },
    leave: () => go(0, "rest"),
  }));
  bag.add(() => svg.replaceChildren());
  wax.sil.classList.add("hi");
  read.textContent = "rest";
  return { set: (v) => { out = v; drawn = NaN; B.wake(); }, destroy: bag.dispose };
}

hairline({
  name: "letter",
  means: "A letter slides into its envelope, the flap folds over it and the seal lands.",
  rules: [1, 5, 6, 8],
  range: [18, 28, 38],
  tour: [[190, 170], [285, 170], [285, 176], null],
  mount,
});
