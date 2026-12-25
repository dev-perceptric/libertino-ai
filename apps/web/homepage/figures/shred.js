/**
 * Shred: a page standing in a shredder on two legs. The pointer's height feeds it through, and what comes out below is
 * ribbons. The slider is how far the ribbons curl.
 */
const { Cam, fit, proj, facing, rings, prism, rrect, poly, seg, fillet, spring, stepS, disposer, mk, solid, put, pointer, register, clamp } = HL;
const W = 104, D = 34, Z0 = 62, Z1 = 86, PW = 72, PH = 58, N = 9, REST = 0.36, MID = D / 2;
const LONG = [0.86, 1, 0.78, 0.94, 0.7, 1, 0.82, 0.96, 0.74];

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  let curl = value;
  const C = Cam(45, 0.5, 1.56);
  fit(C, [[-8, -8, -7], [W + 8, D + 8, -7], [-8, D + 8, -7], [W + 8, -8, 0], [W / 2 - PW / 2, MID, Z1 + PH], [W / 2 + PW / 2, MID, Z1 + PH]], 200, 166);
  const P = proj(C), front = facing(C);
  const g = mk("g", {}, svg);
  const foot = rings(-8, -8, W + 8, D + 8, 6, 1.6);
  put(solid(g), prism(P, front, foot[0], foot[1], -7, 0));
  const leg = (x0, x1) => { const r = rings(x0, 3, x1, D - 3, 3, 1.2); put(solid(g), prism(P, front, r[0], r[1], 0, Z0 + 3)); };
  leg(3, 12);
  const pw = PW / N, X = (W - PW) / 2;
  const strips = LONG.map(() => mk("path", { class: "" }, g));
  leg(W - 12, W - 3);
  put(solid(g), slab(P, rrect(0, Z0, W, Z1, 5, 6), rrect(1.6, Z0 + 1.6, W - 1.6, Z1 - 1.6, 3.6, 6), 0, 0, 0, D));
  // the slot, and one lamp on the front
  mk("path", { class: "nf", d: poly(rrect(X - 4, MID - 2, X + PW + 4, MID + 2, 2, 5).map((q) => P(q.u, q.v, Z1))) }, g);
  mk("path", { class: "nf lo", d: seg(P(10, D, Z0 + 12), P(26, D, Z0 + 12)) }, g);
  const page = mk("path", { class: "hi" }, g), rules = mk("path", { class: "nf lo" }, g);

  let drawn = NaN;
  function draw(k) {
    if (k === drawn) return;
    drawn = k;
    const left = PH * (1 - k), fed = PH - left, top = Z1 + left;
    const shape = left < 0.4 ? [] : fillet([[X, Z1], [X + PW, Z1], [X + PW, top], [X, top]], [0.1, 0.1, Math.min(3, left / 2), Math.min(3, left / 2)]);
    page.setAttribute("d", shape.length ? poly(shape.map(([x, z]) => P(x, MID, z))) : "");
    // the lines written on it go down with it
    const lines = [10, 18, 26, 34, 42, 50].filter((v) => top - v > Z1 + 1.5);
    rules.setAttribute("d", lines.map((v, i) => seg(P(X + 9, MID, top - v), P(X + PW - [30, 9, 14, 9, 22, 9][i], MID, top - v))).join(""));
    strips.forEach((el, i) => {
      const len = Math.min(Z0 - 1, fed * LONG[i] + 2), x0 = X + i * pw + 1, x1 = x0 + pw - 2.6, edge = [[], []];
      for (let j = 0; j <= 14; j += 1) {
        const d = (len * j) / 14, sway = Math.sin(d / 8 + i * 1.9) * curl * (d / Z0);
        edge[0].push(P(x0 + sway * 0.5, MID + sway, Z0 - d));
        edge[1].unshift(P(x1 + sway * 0.5, MID + sway, Z0 - d));
      }
      el.setAttribute("d", poly([...edge[0], ...edge[1]]));
    });
  }

  const k = spring(REST);
  const B = register(stage, (dt) => { const m = stepS(k, dt); draw(clamp(k.x, 0, 1)); return m; });
  bag.add(B.unregister);
  const go = (t, text) => { k.t = t; read.textContent = text; B.wake(); };
  bag.add(pointer(stage, {
    move: ([, y]) => { const t = clamp((y - 70) / 160, 0, 1); go(t, t > 0.97 ? "kept 0" : `page ${100 - Math.round(t * 100)}%`); },
    leave: () => go(REST, "rest"),
  }));
  bag.add(() => svg.replaceChildren());
  read.textContent = "rest";
  return { set: (v) => { curl = v; drawn = NaN; B.wake(); }, destroy: bag.dispose };
}

hairline({
  name: "shred",
  means: "A page goes through a shredder and nothing of it is kept.",
  rules: [1, 3, 5, 6],
  range: [2, 6, 10],
  tour: [[200, 80], [200, 160], [200, 235], null],
  mount,
});
