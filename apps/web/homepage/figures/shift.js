/**
 * Shift: a gear lever in a gate of five. The pointer picks a gate; the lever travels there along the slots, through
 * neutral, as a real one has to. The slider is how far the lever stands out of the box.
 */
const { Cam, fit, proj, facing, unproj, rings, prism, circ, hull, poly, seg, fillet, tween, tset, tval, tdone, disposer, mk, solid, put, flatDot, place, pointer, register, clamp } = HL;
const S = 58, Z = 24, PIVOT = -70, CX = 29, CY = 30, R = 10.5;
const GATES = [[-CX, -CY], [-CX, CY], [0, -CY], [0, CY], [CX, -CY]];
const SLOT = [[-33, -34], [-25, -34], [-25, -4], [-4, -4], [-4, -34], [4, -34], [4, -4], [25, -4], [25, -34], [33, -34], [33, 4], [4, 4], [4, 34], [-4, 34], [-4, 4], [-25, 4], [-25, 34], [-33, 34]];

function mount({ stage, svg, read }, value) {
  const bag = disposer();
  let reach = value;
  const C = Cam(45, 0.5, 1.62);
  fit(C, [[-S, -S, 0], [S, S, -4], [-S, S, 0], [S, -S, 0], [-46, -46, Z + 66], [-46, 46, Z + 60]], 200, 170);
  const P = proj(C), front = facing(C);
  const g = mk("g", {}, svg);
  const base = rings(-S, -S, S, S, 14, 2), plate = rings(-S + 9, -S + 9, S - 9, S - 9, 9, 1.4);
  put(solid(g), prism(P, front, base[0], base[1], 0, Z - 3));
  put(solid(g), prism(P, front, plate[0], plate[1], Z - 3, Z));
  // the slots, with their near wall showing under the far edge
  const slot = fillet(SLOT, SLOT.map(() => 3.6));
  mk("path", { class: "", d: poly(slot.map(([x, y]) => P(x, y, Z))) }, g);
  const dots = GATES.map(([x, y]) => { const el = flatDot(g, C, 2.1, "dot off"); place(el, P(x, y * 1.38, Z)); return el; });
  const stick = mk("path", { class: "sil" }, g), collar = mk("path", { class: "nf lo" }, g);
  const ball = mk("path", { class: "hi" }, g), shine = mk("path", { class: "nf lo" }, g);

  let route = [GATES[0]], tw = tween(1), at = GATES[0], key = "";
  const span = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  function along(t) {
    const total = route.slice(1).reduce((n, p, i) => n + span(route[i], p), 0);
    let left = total * t;
    for (let i = 1; i < route.length; i += 1) {
      const d = span(route[i - 1], route[i]);
      if (left <= d) return d ? [0, 1].map((a) => route[i - 1][a] + ((route[i][a] - route[i - 1][a]) * left) / d) : route[i];
      left -= d;
    }
    return route[route.length - 1];
  }
  function draw() {
    const now = `${at[0].toFixed(2)},${at[1].toFixed(2)},${reach}`;
    if (now === key) return;
    key = now;
    // the stick turns about a pivot under the box, so its foot stays in the slot while the knob swings wide
    const on = (z) => { const k = (z - PIVOT) / (Z - PIVOT); return [at[0] * k, at[1] * k]; };
    const loop = (r, z) => { const [x, y] = on(z); return circ(r, 20).map((q) => P(x + q.u, y + q.v, z)); };
    const top = Z + reach;
    stick.setAttribute("d", poly(hull(loop(2.6, Z).concat(loop(2, top)))));
    collar.setAttribute("d", poly(loop(4.6, top - R - 1)));
    const [x, y] = on(top), c = P(x, y, top + 2), r = R * C.S;
    ball.setAttribute("d", poly(circ(r, 48).map((q) => [c[0] + q.u, c[1] + q.v])));
    shine.setAttribute("d", HL.open(Array.from({ length: 15 }, (_, i) => { const a = (-150 + i * 8) * Math.PI / 180; return [c[0] + Math.cos(a) * (r - 3.4), c[1] + Math.sin(a) * (r - 3.4)]; })));
  }
  const B = register(stage, (_dt, now) => { at = along(tval(tw, now)); draw(); return !tdone(tw, now); });
  bag.add(B.unregister);

  let act = null;
  function pick(i, text) {
    read.textContent = text;
    if (i === act) return;
    act = i;
    const to = GATES[i];
    route = at[0] === to[0] ? [at, to] : [at, [at[0], 0], [to[0], 0], to];
    tw = tween(0);
    tset(tw, 1, performance.now(), 0);
    dots.forEach((el, j) => el.classList.toggle("m", j === i) || el.classList.toggle("off", j !== i));
    B.wake();
  }
  bag.add(pointer(stage, {
    move: (p) => {
      const [x, y] = unproj(C, p[0], p[1], Z);
      const i = GATES.reduce((best, q, j) => (span(q, [x, y]) < span(GATES[best], [x, y]) ? j : best), 0);
      pick(clamp(i, 0, GATES.length - 1), `gear ${i + 1}`);
    },
    leave: () => pick(0, "rest"),
  }));
  bag.add(() => svg.replaceChildren());
  pick(0, "rest");
  return { set: (v) => { reach = v; B.wake(); }, destroy: bag.dispose };
}

hairline({
  name: "shift",
  means: "A gear lever finds the gate you point at, through neutral.",
  rules: [1, 4, 8, 9],
  range: [44, 54, 62],
  tour: [[126, 196], [200, 214], [270, 160], null],
  mount,
});
