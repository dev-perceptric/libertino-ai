/** Line figures for the empty states, drawn on the Hairline engine (./kernel.js, MIT). `funnel` is by Hairline's author. */
/* oxlint-disable unicorn/consistent-function-scoping */
import HL from "./kernel.js";

const FIGS = {};
{
  const hairline = (f) => {
    FIGS[f.name] = f;
  };
  const {
    Cam,
    clamp,
    lerp,
    facing,
    fit,
    prism,
    proj,
    rings,
    rrect,
    circ,
    unproj,
    spring,
    stepS,
    tween,
    tset,
    tval,
    tdone,
    flatDot,
    mk,
    place,
    pointer,
    put,
    register,
    disposer,
    solid,
    hull,
    extremes,
    poly,
    open,
    seg,
    ringAt,
    run,
    fillet,
    rad,
  } = HL;
  const box = (P, f, x0, y0, x1, y1, z0, z1, r = 2, b = 1) => {
    const [o, i] = rings(x0, y0, x1, y1, r, b);
    return prism(P, f, o, i, z0, z1);
  };
  const move2 = (ring, x, y) => ring.map((q) => ({ u: q.u + x, v: q.v + y, nu: q.nu, nv: q.nv }));
  const disc = (P, f, x, y, R, z0, z1, b = 1) =>
    prism(P, f, move2(circ(R, 40), x, y), move2(circ(R - b, 40), x, y), z0, z1);
  /** An upright rounded panel in the x-z plane, from y0 to y1, its face toward the viewer. */
  const panel = (P, x0, x1, z0, z1, y0, y1, r) => {
    const o = rrect(x0, z0, x1, z1, r, 5),
      i = rrect(x0 + 1.6, z0 + 1.6, x1 - 1.6, z1 - 1.6, Math.max(0.4, r - 1.6), 5);
    return {
      sil: poly(hull(o.map((q) => P(q.u, y0, q.v)).concat(o.map((q) => P(q.u, y1, q.v))))),
      crease: poly(i.map((q) => P(q.u, y1, q.v))),
    };
  };
  const live = (stage, svg, tick, move, leave, set) => {
    const bag = disposer(),
      B = register(stage, tick);
    bag.add(B.unregister);
    bag.add(
      pointer(stage, {
        move: (p) => {
          move(p);
          B.wake();
        },
        leave: () => {
          leave();
          B.wake();
        },
      })
    );
    bag.add(() => svg.replaceChildren());
    return {
      set: (v) => {
        set(v);
        B.wake();
      },
      destroy: bag.dispose,
    };
  };
  {
    /** Reader: a job post on a desk, and a reading bar that travels down it. The words worth keeping rise out of the page as the bar passes. */
    const W = 112,
      D = 132,
      TOP = 3,
      LINES = [
        [[8, 62, 1]],
        [
          [8, 40],
          [45, 70],
        ],
        [
          [8, 30],
          [35, 58, 1],
          [63, 102],
        ],
        [[8, 90]],
        [
          [8, 22],
          [27, 66],
          [71, 100, 1],
        ],
        [[8, 78]],
        [
          [8, 34, 1],
          [39, 96],
        ],
        [
          [8, 54],
          [59, 86, 1],
        ],
        [[8, 46]],
      ];
    const Y = (i) => 14 + i * 13;
    function mount({ stage, svg, read }, value) {
      const C = Cam(45, 0.5, 1.68);
      fit(
        C,
        [
          [-9, -4, -3],
          [W + 9, D + 4, -3],
          [W + 9, -4, 0],
          [-9, D + 4, 0],
          [-9, 0, 46],
        ],
        200,
        164
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg);
      let R = value,
        over = false;
      put(solid(g), box(P, front, -4, -4, W + 4, D + 4, -3, 0, 6, 1.6));
      put(solid(g), box(P, front, 0, 0, W, D, 0, TOP, 4, 1.4));
      const rows = LINES.map((parts, i) => {
        const row = mk("g", {}, g);
        return {
          row,
          bits: parts.map(([a, b, key]) => ({
            a,
            b,
            key,
            y: Y(i),
            sp: spring(0, { eps: 0.03 }),
            el: solid(row),
            was: -1,
          })),
        };
      });
      const beam = mk("path", { class: "nf dash" }),
        gate = mk("g", {}, g),
        posts = [solid(gate), solid(gate), solid(gate)];
      const bar = spring(Y(2) + 2, { eps: 0.03 });
      let slot = -1,
        drawn = NaN;
      gate.before(beam);
      const all = rows.flatMap((r) => r.bits),
        keys = all.filter((b) => b.key);
      return live(
        stage,
        svg,
        (dt) => {
          let m = stepS(bar, dt);
          for (const b of all) {
            const d = Math.abs(b.y - bar.t);
            b.sp.t = b.key ? 24 * clamp(1 - d / R, 0, 1) + 3.4 : 1.1;
            if (stepS(b.sp, dt)) m = true;
            if (b.sp.x === b.was) continue;
            b.was = b.sp.x;
            put(
              b.el,
              box(
                P,
                front,
                b.a,
                b.y - (b.key ? 4.4 : 2.2),
                b.b,
                b.y + (b.key ? 4.4 : 2.2),
                TOP,
                TOP + Math.max(0.6, b.sp.x),
                b.key ? 3 : 2,
                b.key ? 1.2 : 0.8
              )
            );
          }
          if (bar.x !== drawn) {
            drawn = bar.x;
            const y = bar.x,
              k = rows.filter((_, i) => Y(i) < y).length;
            put(posts[0], box(P, front, -9, y - 2.4, -4.4, y + 2.4, 0, 38, 1.6, 0.8));
            put(posts[1], box(P, front, W + 4.4, y - 2.4, W + 9, y + 2.4, 0, 38, 1.6, 0.8));
            put(posts[2], box(P, front, -9, y - 3.4, W + 9, y + 3.4, 38, 45, 2.4, 1.1));
            beam.setAttribute("d", seg(P(2, y, TOP), P(W - 2, y, TOP)));
            if (k !== slot) {
              slot = k;
              if (k) rows[k - 1].row.after(beam, gate);
              else rows[0].row.before(beam, gate);
            }
            const best = keys.reduce((a, b) => (Math.abs(b.y - bar.t) < Math.abs(a.y - bar.t) ? b : a));
            keys.forEach((b) => b.el.sil.classList.toggle("hi", b === best));
            read.textContent = over ? `line ${LINES.findIndex((_, i) => Y(i) === best.y) + 1}` : "rest";
          }
          return m;
        },
        (p) => {
          over = true;
          bar.t = clamp(unproj(C, p[0], p[1], TOP)[1], 6, D - 6);
        },
        () => {
          over = false;
          bar.t = Y(2) + 2;
        },
        (v) => {
          R = v;
        }
      );
    }
    hairline({
      name: "reader",
      means: "A reading bar passes down a job post, and the words worth keeping rise off the page.",
      rules: [1, 3, 5, 6],
      range: [16, 26, 42],
      tour: [[262, 100], [196, 140], [140, 190], null],
      mount,
    });
  }
  {
    /** Chairs: a long table with its chairs tucked in, but for one: the open seat. The chair under the pointer rolls out. */
    const N = 4,
      L = 152,
      PITCH = 38,
      SEAT = 24,
      REST = 2;
    function mount({ stage, svg, read }, value) {
      const C = Cam(45, 0.5, 1.5);
      fit(
        C,
        [
          [-8, -26, 0],
          [L + 8, 98, 0],
          [L, -20, 46],
          [0, 98, 0],
          [0, -26, 46],
        ],
        200,
        166
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg);
      let out = value,
        act = -1;
      const cx = (i) => 19 + i * PITCH;
      const chair = (parent) => ({ g: mk("g", {}, parent), p: [] });
      const make = (parent) => {
        const c = chair(parent);
        for (let k = 0; k < 4; k++) c.p.push(solid(c.g));
        return c;
      };
      const draw = (c, x, y, back) => {
        put(c.p[0], disc(P, front, x, y, 8.5, 0, 2, 1.2));
        put(c.p[1], box(P, front, x - 1.8, y - 1.8, x + 1.8, y + 1.8, 2, 15, 1.7, 0.7));
        put(c.p[2], box(P, front, x - 12, y - 11, x + 12, y + 11, 15, 19.5, 6, 1.6));
        const b = panel(P, x - 11, x + 11, 23, 46, back ? y - 12 : y + 9, back ? y - 9 : y + 12, 6);
        put(c.p[3], b);
      };
      for (let i = 0; i < N; i++) draw(make(g), cx(i), -13, true);
      for (const x of [26, L - 26]) {
        put(solid(g), box(P, front, x - 9, 10, x + 9, 34, 0, 2, 3, 1));
        put(solid(g), box(P, front, x - 3, 18, x + 3, 26, 2, 25, 2, 0.9));
      }
      put(solid(g), box(P, front, 0, 0, L, 44, 25, 29, 9, 1.8));
      for (let i = 0; i < N; i++) {
        put(solid(g), box(P, front, cx(i) - 9, 24, cx(i) + 9, 37, 29, 29.9, 1.4, 1));
        mk(
          "path",
          {
            class: "nf lo",
            d: [28, 31, 34].map((y) => seg(P(cx(i) - 6, y, 29.9), P(cx(i) + (y === 34 ? 1 : 6), y, 29.9))).join(""),
          },
          g
        );
      }
      const near = Array.from({ length: N }, (_, i) => ({ c: make(g), t: tween(i === REST ? out : 0), was: NaN }));
      const aim = () => {
        const now = performance.now(),
          a = act < 0 ? REST : act;
        near.forEach((n, i) => {
          tset(n.t, i === a ? out : 0, now, Math.abs(i - a) * 45);
          n.c.p[2].sil.classList.toggle("hi", i === a);
          n.c.p[3].sil.classList.toggle("hi", i === a);
        });
        read.textContent = act < 0 ? "rest" : `seat ${act + 1}`;
      };
      aim();
      return live(
        stage,
        svg,
        (_dt, now) => {
          let m = false;
          near.forEach((n, i) => {
            const v = tval(n.t, now);
            if (v !== n.was) {
              n.was = v;
              draw(n.c, cx(i), 57 + v, false);
            }
            if (!tdone(n.t, now)) m = true;
          });
          return m;
        },
        (p) => {
          const i = clamp(Math.floor(unproj(C, p[0], p[1], SEAT)[0] / PITCH), 0, N - 1);
          if (i !== act) {
            act = i;
            aim();
          }
        },
        () => {
          act = -1;
          aim();
        },
        (v) => {
          out = v;
          aim();
        }
      );
    }
    hairline({
      name: "chairs",
      means: "A long table with one chair pulled out: the open seat. The chair under the pointer rolls out.",
      rules: [1, 2, 5, 8],
      range: [14, 24, 32],
      tour: [[120, 160], [240, 230], [160, 190], null],
      mount,
    });
  }
  {
    /** Bubbles: a question and its answer. As the pointer nears, the answer slides out from behind the question. */
    const W = 78,
      H = 46;
    const shape = (flip) => {
      const t = flip
        ? [
            [W - 26, 10],
            [W - 12, 0],
            [W - 12, 10],
          ]
        : [
            [12, 10],
            [12, 0],
            [26, 10],
          ];
      return fillet([[0, 10], ...t, [W, 10], [W, 10 + H], [0, 10 + H]], [8, 1.4, 1.4, 1.4, 8, 8, 8], 5);
    };
    function mount({ stage, svg, read }, value) {
      const C = Cam(45, 0.5, 1.82);
      fit(
        C,
        [
          [-14, -18, -4],
          [104, 46, -4],
          [104, -18, 0],
          [-14, 46, 0],
          [0, 0, 82],
        ],
        200,
        164
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg);
      let far = value,
        over = false;
      put(solid(g), box(P, front, -14, -18, 104, 46, -4, 0, 12, 2));
      const make = () => {
        const b = mk("g", {}, g);
        return {
          back: mk("path", { class: "sil" }, b),
          face: mk("path", { class: "sil" }, b),
          ln: mk("path", { class: "nf" }, b),
          g: b,
        };
      };
      const ans = make(),
        ask = make(),
        s = spring(0.28, { eps: 0.002 }),
        dots = [0, 1, 2].map(() => mk("circle", { r: 4, class: "dot m" }, ask.g));
      const A = shape(true),
        Q = shape(false);
      let was = NaN;
      const put2 = (o, pts, x, y, z) => {
        o.back.setAttribute("d", poly(pts.map(([u, v]) => P(u + x, y - 6, v + z))));
        o.face.setAttribute("d", poly(pts.map(([u, v]) => P(u + x, y, v + z))));
      };
      return live(
        stage,
        svg,
        (dt) => {
          const m = stepS(s, dt);
          if (s.x !== was) {
            was = s.x;
            const x = lerp(4, 24, s.x),
              z = lerp(2, far, s.x);
            put2(ans, A, x, 2, z);
            ans.ln.setAttribute(
              "d",
              [46, 38, 30].map((v, k) => seg(P(x + 12, 2, v + z), P(x + [64, 58, 40][k], 2, v + z))).join("")
            );
            put2(ask, Q, -4 - 4 * s.x, 28, 2);
            dots.forEach((d, k) => {
              place(d, P(-4 - 4 * s.x + 24 + k * 15, 28, 35));
              d.classList.toggle("m", k !== Math.round(s.x * 2));
            });
            ans.face.classList.toggle("hi", true);
            read.textContent = over ? `reply ${Math.round(s.t * 100)}` : "rest";
          }
          return m;
        },
        (p) => {
          over = true;
          s.t = clamp(1.15 - Math.hypot(p[0] - 200, (p[1] - 160) * 1.2) / 190, 0.1, 1);
        },
        () => {
          over = false;
          s.t = 0.28;
        },
        (v) => {
          far = v;
          was = NaN;
        }
      );
    }
    hairline({
      name: "bubbles",
      means: "A question and its answer: as the pointer nears, the answer rises out from behind the question.",
      rules: [3, 5, 6, 8],
      range: [14, 24, 32],
      tour: [[90, 80], [200, 160], [300, 220], null],
      mount,
    });
  }
  {
    /** Domino: a row of nine. The pointer sets how far the fall has run: one small push does the rest. */
    const N = 9,
      G = 14,
      T = 4.4,
      H = 36,
      DEEP = 24,
      FLAT = 71;
    function mount({ stage, svg, read }, value) {
      const C = Cam(45, 0.5, 1.9);
      fit(
        C,
        [
          [-12, -10, -4],
          [168, DEEP + 10, -4],
          [168, -10, 0],
          [-12, DEEP + 10, 0],
          [0, 0, H],
        ],
        200,
        168
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg),
        row = mk("g", {});
      let wave = value,
        over = false,
        order = "";
      put(solid(g), box(P, front, -12, -10, 168, DEEP + 10, -4, 0, 9, 2));
      g.appendChild(row);
      const items = Array.from({ length: N }, () => {
        const el = solid(row);
        return {
          el,
          face: mk("path", { class: "nf" }, el.g),
          pips: [0, 1, 2].map(() => mk("circle", { r: 1.9, class: "dot m" }, el.g)),
          was: NaN,
        };
      });
      const f = spring(3.6, { eps: 0.004 });
      const smooth = (u) => {
        const s = clamp(u, 0, 1);
        return s * s * (3 - 2 * s);
      };
      const o = fillet(
          [
            [0, 0],
            [T, 0],
            [T, H],
            [0, H],
          ],
          [0.8, 0.8, 1.4, 1.4],
          3
        ),
        inr = fillet(
          [
            [1.2, 1.4],
            [T - 1.2, 1.4],
            [T - 1.2, H - 1.4],
            [1.2, H - 1.4],
          ],
          [0.5, 0.5, 0.5, 0.5],
          2
        );
      return live(
        stage,
        svg,
        (dt) => {
          const m = stepS(f, dt),
            th = items.map((_, i) => (i === N - 1 ? 86 : FLAT) * smooth((f.x - i) / wave));
          items.forEach((d, i) => {
            if (th[i] === d.was) return;
            d.was = th[i];
            const s = Math.sin(rad(th[i])),
              c = Math.cos(rad(th[i])),
              at = (u, y, v) => P(i * G + T + (u - T) * c + v * s, y, v * c - (u - T) * s),
              up = th[i] < 50;
            d.el.sil.setAttribute(
              "d",
              poly(hull(o.map(([u, v]) => at(u, 0, v)).concat(o.map(([u, v]) => at(u, DEEP, v)))))
            );
            d.el.cr.setAttribute("d", poly(inr.map(([u, v]) => at(u, DEEP, v))));
            d.face.setAttribute(
              "d",
              up ? seg(at(T, 4, H / 2), at(T, DEEP - 4, H / 2)) : seg(at(0, 3, H - 3), at(0, DEEP - 3, H - 3))
            );
            d.pips.forEach((e, k) => {
              const lone = k === 0;
              place(e, at(T, lone ? DEEP / 2 : k === 1 ? 7 : DEEP - 7, lone ? H * 0.75 : H * 0.25));
              e.classList.toggle("off", !up);
              e.setAttribute("r", up ? 1.9 : 0);
            });
          });
          const down = th.filter((v) => v > 50.8).length,
            seq = items.map((_, i) => (i < down ? down - 1 - i : i)),
            sig = seq.join();
          if (sig !== order) {
            order = sig;
            seq.forEach((i) => row.appendChild(items[i].el.g));
          }
          const lead = clamp(Math.round(f.t - 1), 0, N - 1);
          items.forEach((d, i) => d.el.sil.classList.toggle("hi", i === lead));
          read.textContent = over ? `step ${lead + 1}` : "rest";
          return m;
        },
        (p) => {
          over = true;
          f.t = clamp(unproj(C, p[0], p[1], 10)[0] / G + 1, 0, N + 3);
        },
        () => {
          over = false;
          f.t = 3.6;
        },
        (v) => {
          wave = v;
        }
      );
    }
    hairline({
      name: "domino",
      means: "A row of dominoes: the pointer sets how far the fall has run, and each one starts the next.",
      rules: [2, 5, 6, 8],
      range: [2.2, 3, 4.2],
      tour: [[120, 120], [200, 170], [320, 240], null],
      mount,
    });
  }
  {
    /** Faders: a small desk of six sliding filters. The one under the pointer follows it, and its neighbours lean the same way. */
    const N = 6,
      PITCH = 19,
      W = N * PITCH + 10,
      D = 96,
      REST = [30, 62, 40, 70, 52, 26];
    function mount({ stage, svg, read }, value) {
      const C = Cam(45, 0.5, 1.74);
      fit(
        C,
        [
          [0, 0, -6],
          [W, D, -6],
          [W, 0, 0],
          [0, D, 0],
          [0, 0, 24],
        ],
        200,
        164
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg);
      let share = value,
        act = -1;
      const X = (i) => 14.5 + i * PITCH;
      put(solid(g), box(P, front, 0, 0, W, D, -6, 6, 9, 2));
      for (let i = 0; i < N; i++) {
        mk("path", { class: "nf", d: poly(ringAt(P, rrect(X(i) - 1.7, 12, X(i) + 1.7, D - 12, 1.7), 6)) }, g);
        mk(
          "path",
          { class: "nf lo", d: [18, 33, 48, 63, 78].map((y) => seg(P(X(i) + 5, y, 6), P(X(i) + 8, y, 6))).join("") },
          g
        );
      }
      const k = REST.map((y) => ({ sp: spring(y, { eps: 0.02 }), el: solid(g), was: NaN }));
      k.forEach((q) => {
        q.line = mk("path", { class: "nf" }, q.el.g);
      });
      const mark = () => {
        const a = act < 0 ? 3 : act;
        k.forEach((q, i) => {
          q.el.sil.classList.toggle("hi", i === a);
          q.line.classList.toggle("hi", i === a);
        });
        read.textContent = act < 0 ? "rest" : `filter ${act + 1}`;
      };
      mark();
      return live(
        stage,
        svg,
        (dt) => {
          let m = false;
          k.forEach((q, i) => {
            if (stepS(q.sp, dt)) m = true;
            if (q.sp.x === q.was) return;
            const y = (q.was = q.sp.x);
            put(q.el, box(P, front, X(i) - 6, y - 9, X(i) + 6, y + 9, 7, 17, 3, 1.4));
            q.line.setAttribute("d", seg(P(X(i) - 4, y, 17), P(X(i) + 4, y, 17)));
          });
          return m;
        },
        (p) => {
          const q = unproj(C, p[0], p[1], 6),
            y = clamp(q[1], 21, D - 21);
          act = clamp(Math.floor((q[0] - 5) / PITCH), 0, N - 1);
          k.forEach((e, i) => {
            const d = Math.abs(i - act);
            e.sp.t = d ? lerp(REST[i], y, share / d ** 1.5) : y;
          });
          mark();
        },
        () => {
          act = -1;
          k.forEach((e, i) => {
            e.sp.t = REST[i];
          });
          mark();
        },
        (v) => {
          share = v;
        }
      );
    }
    hairline({
      name: "faders",
      means: "A desk of six sliding filters: one follows the pointer and its neighbours lean the same way.",
      rules: [1, 3, 5, 8],
      range: [0, 0.45, 0.8],
      tour: [[150, 130], [200, 190], [280, 170], null],
      mount,
    });
  }
  {
    /** Bricks: a baseboard with room for one more. As the pointer nears, the loose brick comes down and clicks into place. */
    const U = 17,
      A = 6 * U,
      B = 4 * U,
      BASE = 5,
      HB = 17;
    function mount({ stage, svg, read }, value) {
      const C = Cam(45, 0.5, 1.9);
      fit(
        C,
        [
          [-2, -2, -2],
          [A + 2, B + 2, -2],
          [A + 2, -2, 0],
          [-2, B + 2, 0],
          [0, 0, 56],
        ],
        200,
        166
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg);
      let high = value,
        over = false,
        was = NaN;
      const pegs = (parent, x, y, w, d) => {
        const o = [];
        for (let s = 0; s < w + d - 1; s++)
          for (let i = 0; i < w; i++) {
            const j = s - i;
            if (j >= 0 && j < d) o.push({ x: x + (i + 0.5) * U, y: y + (j + 0.5) * U, el: solid(parent) });
          }
        return o;
      };
      const cap = (o, z) => o.forEach((q) => put(q.el, disc(P, front, q.x, q.y, 5, z, z + 3.4, 1.1)));
      put(solid(g), box(P, front, -2, -2, A + 2, B + 2, -2, BASE, 5, 1.6));
      cap(pegs(g, 0, 0, 6, 4), BASE);
      const brick = (x, y, w, d) => {
        const b = mk("g", {}, g),
          el = solid(b),
          pg = pegs(b, x, y, w, d);
        return (z) => {
          put(el, box(P, front, x + 0.5, y + 0.5, x + w * U - 0.5, y + d * U - 0.5, z, z + HB, 2.4, 1.2));
          cap(pg, z + HB);
          return el;
        };
      };
      brick(0, 0, 2, 2)(BASE);
      brick(0, 0, 2, 2)(BASE + HB);
      brick(4 * U, 0, 2, 2)(BASE);
      const loose = brick(2 * U, 2 * U, 4, 2),
        s = spring(0.7, { eps: 0.002 });
      return live(
        stage,
        svg,
        (dt) => {
          const m = stepS(s, dt);
          if (s.x !== was) {
            was = s.x;
            loose(BASE + high * clamp(s.x, 0, 1.2)).sil.classList.add("hi");
            read.textContent = over ? (s.t < 0.05 ? "joined" : "open") : "rest";
          }
          return m;
        },
        (p) => {
          over = true;
          s.t = clamp((Math.hypot(p[0] - 215, (p[1] - 175) * 1.3) - 55) / 120, 0, 1);
        },
        () => {
          over = false;
          s.t = 0.7;
        },
        (v) => {
          high = v;
          was = NaN;
        }
      );
    }
    hairline({
      name: "bricks",
      means: "A baseboard with room for one more: as the pointer nears, the loose brick comes down and joins.",
      rules: [3, 5, 6, 9],
      range: [18, 30, 40],
      tour: [[60, 90], [215, 175], [350, 260], null],
      mount,
    });
  }
  {
    /** Bell: a counter bell. The nearer the pointer, the further its button sinks and the wider its rings travel. */
    const R = 36;
    function mount({ stage, svg, read }, value) {
      const C = Cam(45, 0.5, 1.92);
      fit(
        C,
        [
          [-70, 70, 0],
          [70, -70, 0],
          [62, 62, 0],
          [0, 0, 62],
          [-62, -62, 0],
        ],
        200,
        166
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg);
      let wide = value,
        over = false,
        was = NaN;
      const waves = [0, 1, 2].map((k) => mk("path", { class: k ? "nf lo" : "nf" }, g));
      put(solid(g), disc(P, front, 0, 0, 44, 0, 6, 1.8));
      const dome = Array.from({ length: 13 }, (_, k) => {
        const a = rad(k * 6.4);
        return ringAt(P, circ(R * Math.cos(a), 48), 8 + 30 * Math.sin(a));
      });
      mk("path", { class: "sil hi", d: poly(hull(dome.flat())) }, g);
      mk("path", { class: "nf", d: open(ringAt(P, run(circ(R - 0.6, 64), front), 12)) }, g);
      mk(
        "path",
        {
          class: "nf lo",
          d: open(
            Array.from({ length: 12 }, (_, k) => {
              const a = rad(18 + k * 4.6),
                t = rad(148);
              return P(
                R * 0.93 * Math.cos(a) * Math.cos(t),
                R * 0.93 * Math.cos(a) * Math.sin(t),
                8 + 28 * Math.sin(a)
              );
            })
          ),
        },
        g
      );
      const stem = solid(g),
        cap = solid(g),
        s = spring(0.22, { eps: 0.002 });
      return live(
        stage,
        svg,
        (dt) => {
          const m = stepS(s, dt);
          if (s.x !== was) {
            was = s.x;
            const d = 7 * clamp(s.x, 0, 1);
            put(stem, disc(P, front, 0, 0, 3.2, 37, 48 - d, 0.8));
            put(cap, disc(P, front, 0, 0, 8.5, 47 - d, 52 - d, 1.5));
            waves.forEach((w, k) =>
              w.setAttribute("d", poly(ringAt(P, circ(48 + (k + 1) * lerp(3, wide, clamp(s.x, 0, 1.1)), 72), 0)))
            );
            read.textContent = over ? (s.t > 0.8 ? "ring" : "near") : "rest";
          }
          return m;
        },
        (p) => {
          over = true;
          s.t = clamp(1.2 - Math.hypot(p[0] - 200, (p[1] - 110) * 1.2) / 150, 0, 1);
        },
        () => {
          over = false;
          s.t = 0.22;
        },
        (v) => {
          wide = v;
          was = NaN;
        }
      );
    }
    hairline({
      name: "bell",
      means: "A counter bell: the nearer the pointer, the further the button sinks and the wider its rings travel.",
      rules: [3, 5, 8, 9],
      range: [8, 13, 15],
      tour: [[90, 60], [200, 110], [320, 240], null],
      mount,
    });
  }
  {
    /** Tokens: five stacks, each taller than the last. The chosen amount is bright; the stack under the pointer loosens to be counted. */
    const COUNT = [1, 2, 4, 7, 10],
      PITCH = 29,
      R = 11.5,
      HT = 4.6,
      D = 34;
    function mount({ stage, svg, read }, value) {
      const L = COUNT.length * PITCH + 6,
        C = Cam(45, 0.5, 1.86);
      fit(
        C,
        [
          [0, 0, -5],
          [L, D, -5],
          [L, 0, 0],
          [0, D, 0],
          [L - 18, D / 2, 74],
        ],
        200,
        166
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg);
      let pick = Math.round(value),
        act = -1;
      const X = (i) => 17.5 + i * PITCH;
      put(solid(g), box(P, front, 0, 0, L, D, -5, 0, 9, 2));
      const st = COUNT.map((n, i) => ({
        n,
        gap: spring(0.5, { eps: 0.01 }),
        was: NaN,
        els: Array.from({ length: n }, () => solid(g)),
        wob: Array.from({ length: n }, (_, k) => [Math.sin(k * 2.3 + i) * 0.9, Math.cos(k * 1.7 + i * 2) * 0.9]),
      }));
      const mark = () => {
        const a = act < 0 ? pick : act;
        st.forEach((s, i) => {
          s.gap.t = i === act ? 2.6 : 0.5;
          s.els.forEach((e) => e.sil.classList.toggle("hi", i === a));
        });
        read.textContent = act < 0 ? "rest" : `stack ${act + 1}`;
      };
      mark();
      return live(
        stage,
        svg,
        (dt) => {
          let m = false;
          st.forEach((s, i) => {
            if (stepS(s.gap, dt)) m = true;
            if (s.gap.x === s.was) return;
            s.was = s.gap.x;
            s.els.forEach((e, k) => {
              const z = k * (HT + s.gap.x);
              put(e, disc(P, front, X(i) + s.wob[k][0], D / 2 + s.wob[k][1], R, z, z + HT, 1.7));
            });
          });
          return m;
        },
        (p) => {
          const xs = st.map((_, i) => P(X(i), D / 2, 0)[0]),
            i = xs.reduce((a, x, k) => (Math.abs(x - p[0]) < Math.abs(xs[a] - p[0]) ? k : a), 0);
          if (i !== act) {
            act = i;
            mark();
          }
        },
        () => {
          act = -1;
          mark();
        },
        (v) => {
          pick = clamp(Math.round(v), 0, 4);
          mark();
        }
      );
    }
    hairline({
      name: "tokens",
      means: "Five stacks of tokens, each taller than the last. The stack you choose lights up.",
      rules: [1, 4, 5, 8],
      range: [0, 2, 4],
      tour: [[110, 150], [200, 190], [290, 200], null],
      mount,
    });
  }
  {
    /** Doors: four front doors on a step. The one under the pointer swings open; at rest, one is already ajar. */
    const N = 4,
      PITCH = 36,
      WD = 22,
      HD = 46,
      Y1 = 14,
      REST = 1;
    function mount({ stage, svg, read }, value) {
      const C = Cam(45, 0.5, 1.72);
      fit(
        C,
        [
          [-6, 0, -5],
          [N * PITCH + 4, 58, -5],
          [N * PITCH + 4, 0, 0],
          [-6, 58, 0],
          [0, 6, HD + 6],
        ],
        200,
        166
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg);
      let wide = value,
        act = -1;
      put(solid(g), box(P, front, -6, 0, N * PITCH + 4, 58, -5, 0, 9, 2));
      const X = (i) => 6 + i * PITCH;
      const d = Array.from({ length: N }, (_, i) => {
        const x = X(i),
          mat = solid(g),
          frame = solid(g);
        put(mat, box(P, front, x + 1, 30, x + WD - 1, 44, 0, 1.4, 2.4, 1.6));
        const f = panel(P, x - 4, x + WD + 4, 0, HD + 5, Y1 - 6, Y1, 4);
        f.crease = "";
        put(frame, f);
        mk("path", { class: "nf", d: poly(rrect(x, 0.6, x + WD, HD, 2, 4).map((q) => P(q.u, Y1, q.v))) }, g);
        mk("path", { class: "nf lo", d: seg(P(x + 1, Y1 - 5, 0.8), P(x + WD - 1, Y1 - 5, 0.8)) }, g);
        const leaf = mk("g", {}, g);
        return {
          mat,
          edge: mk("path", { class: "sil" }, leaf),
          face: mk("path", { class: "sil" }, leaf),
          trim: mk("path", { class: "nf lo" }, leaf),
          knob: mk("circle", { r: 2.2, class: "dot" }, leaf),
          t: tween(i === REST ? wide * 0.5 : 0),
          was: NaN,
        };
      });
      const rim = rrect(0, 0.8, WD, HD, 1.8, 4),
        tops = rrect(4, 25, WD - 4, HD - 5, 1.6, 4),
        low = rrect(4, 5, WD - 4, 20, 1.6, 4);
      const aim = () => {
        const now = performance.now(),
          a = act < 0 ? REST : act;
        d.forEach((q, i) => {
          tset(q.t, i === a ? (act < 0 ? wide * 0.5 : wide) : 0, now, Math.abs(i - a) * 45);
          for (const e of [q.edge, q.face, q.mat.sil]) e.classList.toggle("hi", i === a);
        });
        read.textContent = act < 0 ? "rest" : `door ${act + 1}`;
      };
      aim();
      return live(
        stage,
        svg,
        (_dt, now) => {
          let m = false;
          d.forEach((q, i) => {
            const th = tval(q.t, now);
            if (!tdone(q.t, now)) m = true;
            if (th === q.was) return;
            q.was = th;
            const c = Math.cos(rad(th)),
              s = Math.sin(rad(th)),
              at = (u, v, w = 0) => P(X(i) + u * c + w * s, Y1 + 0.6 + u * s - w * c, v);
            q.edge.setAttribute(
              "d",
              poly(hull(rim.map((p) => at(p.u, p.v)).concat(rim.map((p) => at(p.u, p.v, 2.2)))))
            );
            q.face.setAttribute("d", poly(rim.map((p) => at(p.u, p.v))));
            q.trim.setAttribute("d", poly(tops.map((p) => at(p.u, p.v))) + poly(low.map((p) => at(p.u, p.v))));
            place(q.knob, at(WD - 3, 22.5));
          });
          return m;
        },
        (p) => {
          const xs = d.map((_, i) => P(X(i) + WD / 2, Y1, HD / 2)[0]),
            i = xs.reduce((a, x, k) => (Math.abs(x - p[0]) < Math.abs(xs[a] - p[0]) ? k : a), 0);
          if (i !== act) {
            act = i;
            aim();
          }
        },
        () => {
          act = -1;
          aim();
        },
        (v) => {
          wide = v;
          aim();
        }
      );
    }
    hairline({
      name: "doors",
      means: "Four front doors on a step: the one under the pointer swings open.",
      rules: [1, 2, 5, 8],
      range: [40, 68, 82],
      tour: [[140, 130], [280, 190], [235, 170], null],
      mount,
    });
  }
  {
    /** Clock: a stopwatch on its back. Its hand turns toward the pointer. */
    const R = 56,
      TOP = 10;
    function mount({ stage, svg, read }, value) {
      const C = Cam(45, 0.5, 1.72);
      fit(
        C,
        [
          [-R, R, 0],
          [R, -R, 0],
          [R, R, -4],
          [-R - 14, -R - 14, 14],
        ],
        200,
        166
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg);
      let over = false,
        was = NaN,
        pull = value;
      const at = (a, r, z = TOP) => P(r * Math.cos(rad(a)), r * Math.sin(rad(a)), z);
      put(solid(g), disc(P, front, -47, -47, 11, 1, 9, 1.6));
      put(solid(g), disc(P, front, -8, -65, 6, 2, 8, 1.2));
      put(solid(g), disc(P, front, 0, 0, R, 0, TOP, 2.2));
      mk("path", { class: "nf", d: poly(ringAt(P, circ(R - 9, 72), TOP)) }, g);
      for (let k = 0; k < 12; k++)
        mk(
          "path",
          {
            class: k % 3 ? "nf lo" : "nf sil",
            d: seg(at(225 + k * 30, R - (k % 3 ? 17 : 21)), at(225 + k * 30, R - 13)),
          },
          g
        );
      const gone = mk("path", { class: "nf dash" }, g),
        hand = mk("path", { class: "sil hi" }, g);
      put(solid(g), disc(P, front, 0, 0, 5, TOP, TOP + 4, 1.2));
      const REST = 62,
        s = spring(REST, { eps: 0.05 });
      return live(
        stage,
        svg,
        (dt) => {
          const m = stepS(s, dt);
          if (s.x !== was) {
            was = s.x;
            const a = 225 + s.x,
              long = R - 16;
            hand.setAttribute(
              "d",
              poly([at(a + 90, 2.6, TOP + 2), at(a, long, TOP + 2), at(a - 90, 2.6, TOP + 2), at(a + 180, 12, TOP + 2)])
            );
            const n = Math.max(2, Math.ceil(Math.abs(s.x) / 8));
            gone.setAttribute("d", open(Array.from({ length: n + 1 }, (_, k) => at(225 + (s.x * k) / n, R - 27))));
            read.textContent = over ? `${Math.round((((s.t % 360) + 360) % 360) / 6)} min` : "rest";
          }
          return m;
        },
        (p) => {
          over = true;
          const [x, y] = unproj(C, p[0], p[1], TOP);
          if (Math.hypot(x, y) < 5) return;
          const to = (Math.atan2(y, x) * 180) / Math.PI - 225,
            near = s.t + ((((to - s.t) % 360) + 540) % 360) - 180;
          s.t = lerp(REST, clamp(near, -330, 690), pull);
        },
        () => {
          over = false;
          s.t = REST;
        },
        (v) => {
          pull = v;
        }
      );
    }
    hairline({
      name: "clock",
      means: "A stopwatch on its back: the hand turns toward the pointer and leaves the time behind it.",
      rules: [3, 5, 8, 9],
      range: [0.6, 1, 1.1],
      tour: [[250, 130], [260, 210], [140, 210], null],
      mount,
    });
  }
  {
    /** Calendar: a month on a pad. The day under the pointer rises, and the days around it rise less. */
    const COLS = 6,
      ROWS = 4,
      CELL = 22,
      W = COLS * CELL,
      D = ROWS * CELL,
      TOP = 6;
    const BOOKED = (i, j) => j === 2 && i >= 2 && i <= 4;
    function mount({ stage, svg, read }, value) {
      const C = Cam(45, 0.5, 1.66);
      fit(
        C,
        [
          [-8, -20, 0],
          [W + 8, D + 8, 0],
          [W + 8, -20, 0],
          [-8, D + 8, 0],
          [0, -14, 18],
        ],
        200,
        166
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg),
        days = [];
      let high = value,
        act = null;
      put(solid(g), box(P, front, -8, -20, W + 8, D + 8, 0, TOP, 8, 2));
      for (let k = 0; k < 5; k++)
        put(solid(g), box(P, front, 10 + k * 27, -17, 15 + k * 27, -8, TOP, TOP + 9, 2.4, 0.9));
      for (let s = 0; s <= COLS + ROWS - 2; s++)
        for (let i = 0; i < COLS; i++) {
          const j = s - i;
          if (j < 0 || j >= ROWS || (j === ROWS - 1 && i > 3)) continue;
          days.push({ i, j, el: solid(g), t: tween(BOOKED(i, j) ? 9 : 2), was: NaN });
        }
      const aim = () => {
        const now = performance.now();
        days.forEach((d) => {
          const far = act ? Math.hypot(d.i - act.i, d.j - act.j) : 0;
          tset(
            d.t,
            act
              ? 2 + high * [1, 0.36, 0.13][Math.min(2, Math.floor(far + 0.4))] * (far > 2.6 ? 0 : 1)
              : BOOKED(d.i, d.j)
                ? 9
                : 2,
            now,
            act ? far * 35 : 0
          );
          d.el.sil.classList.toggle("hi", act ? far === 0 : BOOKED(d.i, d.j));
        });
        read.textContent = act ? `day ${act.j * COLS + act.i + 1} · 0` : "rest";
      };
      aim();
      return live(
        stage,
        svg,
        (_dt, now) => {
          let m = false;
          days.forEach((d) => {
            const h = tval(d.t, now);
            if (!tdone(d.t, now)) m = true;
            if (h === d.was) return;
            d.was = h;
            put(
              d.el,
              box(
                P,
                front,
                d.i * CELL + 2,
                d.j * CELL + 2,
                (d.i + 1) * CELL - 2,
                (d.j + 1) * CELL - 2,
                TOP,
                TOP + h,
                3.4,
                1.3
              )
            );
          });
          return m;
        },
        (p) => {
          const [x, y] = unproj(C, p[0], p[1], TOP + 2),
            i = clamp(Math.floor(x / CELL), 0, COLS - 1),
            j = clamp(Math.floor(y / CELL), 0, ROWS - 1);
          const d = days.find((q) => q.i === i && q.j === j) ?? days.find((q) => q.i === 3 && q.j === ROWS - 1);
          if (d !== act) {
            act = d;
            aim();
          }
        },
        () => {
          act = null;
          aim();
        },
        (v) => {
          high = v;
          aim();
        }
      );
    }
    hairline({
      name: "calendar",
      means: "A month on a pad: the day under the pointer rises, and the days around it rise less.",
      rules: [1, 2, 3, 5],
      range: [10, 18, 24],
      tour: [[130, 160], [200, 130], [270, 190], null],
      mount,
    });
  }
  {
    /** Board: three columns of cards. The loose card travels to the column under the pointer. */
    const COL = 44,
      GAP = 8,
      D = 118,
      TOP = 5,
      CARD = 22,
      FILL = [[0, 1, 2], [0, 1], [0]];
    function mount({ stage, svg, read }, value) {
      const W = 3 * COL + 2 * GAP,
        X = (i) => i * (COL + GAP),
        C = Cam(45, 0.5, 1.62);
      fit(
        C,
        [
          [-8, -8, -5],
          [W + 8, D + 8, -5],
          [W + 8, -8, 0],
          [-8, D + 8, 0],
          [0, 0, 22],
        ],
        200,
        164
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg);
      let lift = value,
        act = -1,
        was = "";
      put(solid(g), box(P, front, -8, -8, W + 8, D + 8, -5, 0, 10, 2.2));
      const cols = FILL.map((cards, i) => {
        const tray = solid(g);
        put(tray, box(P, front, X(i), 0, X(i) + COL, D, 0, TOP, 6, 1.6));
        mk("path", { class: "nf", d: seg(P(X(i) + 7, 7, TOP), P(X(i) + [26, 20, 30][i], 7, TOP)) }, g);
        cards.forEach((k) => {
          const y = 14 + k * (CARD + 4);
          put(solid(g), box(P, front, X(i) + 5, y, X(i) + COL - 5, y + CARD, TOP, TOP + 4, 3.4, 1.3));
          mk(
            "path",
            {
              class: "nf lo",
              d:
                seg(P(X(i) + 11, y + 8, TOP + 4), P(X(i) + 31, y + 8, TOP + 4)) +
                seg(P(X(i) + 11, y + 14, TOP + 4), P(X(i) + 23, y + 14, TOP + 4)),
            },
            g
          );
        });
        return tray;
      });
      const Y = [92, 66, 40],
        shade = mk("path", { class: "nf dash" }, g),
        card = solid(g),
        ln = mk("path", { class: "nf" }, g);
      const x = tween(1),
        y = tween(Y[1]),
        z = spring(9, { eps: 0.03 });
      card.sil.classList.add("hi");
      const aim = () => {
        const now = performance.now(),
          i = act < 0 ? 1 : act;
        tset(x, i, now, 0);
        tset(y, Y[i], now, 0);
        read.textContent = act < 0 ? "rest" : `column ${act + 1}`;
      };
      aim();
      return live(
        stage,
        svg,
        (dt, now) => {
          const a = tval(x, now),
            b = tval(y, now),
            moving = !tdone(x, now) || !tdone(y, now);
          z.t = moving ? lift : 9;
          const m = stepS(z, dt),
            key = `${a} ${b} ${z.x}`;
          if (key !== was) {
            was = key;
            const u = X(a) + 5,
              h = TOP + z.x;
            put(card, box(P, front, u, b, u + COL - 10, b + CARD, h, h + 4, 3.4, 1.3));
            ln.setAttribute(
              "d",
              seg(P(u + 6, b + 8, h + 4), P(u + 26, b + 8, h + 4)) +
                seg(P(u + 6, b + 14, h + 4), P(u + 18, b + 14, h + 4))
            );
            shade.setAttribute("d", poly(ringAt(P, rrect(u, b, u + COL - 10, b + CARD, 3.4), TOP)));
          }
          return m || moving;
        },
        (p) => {
          const i = clamp(Math.floor(unproj(C, p[0], p[1], TOP)[0] / (COL + GAP)), 0, cols.length - 1);
          if (i !== act) {
            act = i;
            aim();
          }
        },
        () => {
          act = -1;
          aim();
        },
        (v) => {
          lift = v;
        }
      );
    }
    hairline({
      name: "board",
      means: "Three columns of cards: the loose card travels to the column under the pointer.",
      rules: [1, 4, 5, 8],
      range: [14, 20, 28],
      tour: [[120, 150], [200, 180], [290, 220], null],
      mount,
    });
  }
  {
    /** Receipt: a small printer. The pointer's height pulls the paper out of it. */
    const W = 78,
      D = 58,
      H = 26,
      X0 = 14,
      X1 = 64,
      Y = 25;
    function mount({ stage, svg, read }, value) {
      const C = Cam(45, 0.5, 1.72);
      fit(
        C,
        [
          [-5, -5, 0],
          [W + 5, D + 5, 0],
          [W + 5, -5, 0],
          [-5, D + 5, 0],
          [X0, Y, H + 98],
        ],
        200,
        166
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg);
      let far = value,
        over = false,
        was = NaN;
      put(solid(g), box(P, front, -5, -5, W + 5, D + 5, 0, 4, 9, 1.8));
      put(solid(g), box(P, front, 0, 0, W, D, 4, H, 9, 2.2));
      put(solid(g), box(P, front, X0 - 5, Y - 5, X1 + 5, Y + 6, H, H + 2, 3, 1));
      mk("path", { class: "nf lo", d: seg(P(12, D, 13), P(40, D, 13)) }, g);
      mk("circle", { r: 2.2, class: "dot m" }, g).setAttribute("transform", `translate(${P(62, D, 13).join(" ")})`);
      const back = mk("path", { class: "sil" }, g),
        page = mk("path", { class: "sil hi" }, g),
        rows = mk("path", { class: "nf" }, g),
        sum = mk("path", { class: "nf sil" }, g);
      const s = spring(58, { eps: 0.04 }),
        z0 = H + 2;
      return live(
        stage,
        svg,
        (dt) => {
          const m = stepS(s, dt);
          if (s.x !== was) {
            was = s.x;
            const top = z0 + s.x,
              teeth = Array.from({ length: 11 }, (_, k) => [X0 + (k * (X1 - X0)) / 10, top - (k % 2 ? 0 : 4)]);
            const edge = [[X0, z0], ...teeth, [X1, z0]];
            back.setAttribute("d", poly(edge.map(([x, z]) => P(x, Y - 1.4, z))));
            page.setAttribute("d", poly(edge.map(([x, z]) => P(x, Y, z))));
            const line = (k) => top - 14 - k * 9;
            rows.setAttribute(
              "d",
              [0, 1, 2, 4, 5, 6, 7]
                .filter((k) => line(k) > z0 + 2)
                .map(
                  (k) =>
                    seg(P(X0 + 7, Y, line(k)), P(X0 + [24, 18, 28, 20, 26, 16, 22][k % 7], Y, line(k))) +
                    seg(P(X1 - 13, Y, line(k)), P(X1 - 7, Y, line(k)))
                )
                .join("")
            );
            sum.setAttribute("d", line(3) > z0 + 2 ? seg(P(X0 + 7, Y, line(3)), P(X1 - 7, Y, line(3))) : "");
            read.textContent = over ? `paper ${Math.round(s.t)}` : "rest";
          }
          return m;
        },
        (p) => {
          over = true;
          s.t = clamp(lerp(far, 22, (p[1] - 50) / 190), 22, far);
        },
        () => {
          over = false;
          s.t = 58;
        },
        (v) => {
          far = v;
        }
      );
    }
    hairline({
      name: "receipt",
      means: "A small printer: the pointer's height pulls the paper out of it.",
      rules: [3, 5, 6, 8],
      range: [70, 90, 98],
      tour: [[200, 60], [210, 190], [200, 100], null],
      mount,
    });
  }
  {
    /** Envelope: an open envelope on a ledge. As the pointer nears, the letter rises out of it. */
    const W = 104,
      H = 62;
    function mount({ stage, svg, read }, value) {
      const C = Cam(45, 0.5, 1.66);
      fit(
        C,
        [
          [-12, -14, -4],
          [W + 12, 28, -4],
          [W + 12, -14, 0],
          [-12, 28, 0],
          [10, 6, 106],
        ],
        200,
        166
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg);
      let far = value,
        over = false,
        was = NaN;
      const flat = (pts, y) => poly(pts.map(([x, z]) => P(x, y, z)));
      put(solid(g), box(P, front, -12, -14, W + 12, 28, -4, 0, 10, 2));
      const flap = fillet(
        [
          [0, 0],
          [0, H],
          [W / 2, H + 36],
          [W, H],
          [W, 0],
        ],
        [4, 3, 7, 3, 4],
        4
      );
      mk(
        "path",
        { class: "sil", d: poly(hull(flap.map(([x, z]) => P(x, 0, z)).concat(flap.map(([x, z]) => P(x, 2, z))))) },
        g
      );
      mk(
        "path",
        {
          class: "nf lo",
          d: flat(
            fillet(
              [
                [3, H],
                [W / 2, H + 32],
                [W - 3, H],
              ],
              [1, 6, 1],
              4
            ),
            2
          ),
        },
        g
      );
      const letter = solid(g),
        text = mk("path", { class: "nf" }, g);
      const pocket = fillet(
        [
          [0, 0],
          [0, H],
          [W / 2, H * 0.46],
          [W, H],
          [W, 0],
        ],
        [4, 2, 6, 2, 4],
        4
      );
      mk("path", { class: "sil", d: flat(pocket, 9) }, g);
      mk("path", { class: "sil", d: flat(pocket, 11) }, g);
      mk(
        "path",
        {
          class: "nf lo",
          d: seg(P(3, 11, 3), P(W * 0.42, 11, H * 0.42)) + seg(P(W - 3, 11, 3), P(W * 0.58, 11, H * 0.42)),
        },
        g
      );
      letter.sil.classList.add("hi");
      const s = spring(0.4, { eps: 0.002 });
      return live(
        stage,
        svg,
        (dt) => {
          const m = stepS(s, dt);
          if (s.x !== was) {
            was = s.x;
            const z = 6 + far * s.x;
            put(letter, panel(P, 9, W - 9, z, z + 58, 4, 6, 4));
            text.setAttribute(
              "d",
              [48, 40, 32, 24].map((v, k) => seg(P(18, 6, z + v), P(18 + [30, 62, 54, 58][k], 6, z + v))).join("")
            );
            read.textContent = over ? `letter ${Math.round(s.t * 100)}` : "rest";
          }
          return m;
        },
        (p) => {
          over = true;
          s.t = clamp(1.2 - Math.hypot(p[0] - 200, (p[1] - 140) * 1.2) / 170, 0.05, 1);
        },
        () => {
          over = false;
          s.t = 0.4;
        },
        (v) => {
          far = v;
          was = NaN;
        }
      );
    }
    hairline({
      name: "envelope",
      means: "An open envelope: as the pointer nears, the letter rises out of it.",
      rules: [3, 5, 6, 8],
      range: [28, 42, 50],
      tour: [[90, 70], [200, 140], [320, 240], null],
      mount,
    });
  }
  {
    /** Stamp: a hand stamp over a sheet. The nearer the pointer, the lower the stamp, until it leaves its mark. */
    const W = 132,
      D = 100,
      X = 88,
      Y = 52;
    function mount({ stage, svg, read }, value) {
      const C = Cam(45, 0.5, 1.7);
      fit(
        C,
        [
          [-6, -6, -4],
          [W + 6, D + 6, -4],
          [W + 6, -6, 0],
          [-6, D + 6, 0],
          [X - 40, Y - 20, 88],
        ],
        200,
        168
      );
      const P = proj(C),
        front = facing(C),
        g = mk("g", {}, svg);
      let up = value,
        over = false,
        was = NaN;
      put(solid(g), box(P, front, -6, -6, W + 6, D + 6, -4, 0, 8, 2));
      put(solid(g), box(P, front, 0, 0, W, D, 0, 2, 4, 1.4));
      mk("path", { class: "nf", d: seg(P(12, 14, 2), P(56, 14, 2)) }, g);
      mk(
        "path",
        {
          class: "nf lo",
          d: [28, 38, 48, 58, 68].map((y, k) => seg(P(12, y, 2), P([52, 46, 54, 40, 48][k], y, 2))).join(""),
        },
        g
      );
      mk("path", { class: "nf dash", d: seg(P(12, 86, 2), P(56, 86, 2)) }, g);
      const mark = mk("g", {}, g),
        ringPath = (r) => poly(ringAt(P, move2(circ(r, 48), X, Y), 2));
      const outer = mk("path", { class: "nf", d: ringPath(20) }, mark);
      mk("path", { class: "nf", d: ringPath(15.5) }, mark);
      mk("path", { class: "nf sil", d: open([P(X - 7, Y + 1, 2), P(X - 1, Y + 7, 2), P(X + 8, Y - 6, 2)]) }, mark);
      const foot = solid(g),
        neck = solid(g),
        knob = solid(g),
        s = spring(0.62, { eps: 0.002 });
      foot.sil.classList.add("hi");
      return live(
        stage,
        svg,
        (dt) => {
          const m = stepS(s, dt);
          if (s.x !== was) {
            was = s.x;
            const z = 2.6 + up * Math.max(0, s.x);
            put(foot, disc(P, front, X, Y, 22, z, z + 9, 2));
            put(neck, disc(P, front, X, Y, 6.5, z + 9, z + 26, 1.4));
            put(knob, disc(P, front, X, Y, 11.5, z + 26, z + 37, 3));
            outer.classList.toggle("lo", s.x < 0.1);
            read.textContent = over ? (s.t < 0.1 ? "approved" : "near") : "rest";
          }
          return m;
        },
        (p) => {
          over = true;
          s.t = clamp((Math.hypot(p[0] - 225, (p[1] - 150) * 1.2) - 26) / 130, 0, 1);
        },
        () => {
          over = false;
          s.t = 0.62;
        },
        (v) => {
          up = v;
          was = NaN;
        }
      );
    }
    hairline({
      name: "stamp",
      means: "A hand stamp over a sheet: the nearer the pointer, the lower it comes, until it leaves its mark.",
      rules: [3, 5, 8, 9],
      range: [34, 46, 50],
      tour: [[90, 70], [225, 150], [330, 250], null],
      mount,
    });
  }
  {
    /**
     * Funnel: four trays stepping down towards the viewer, each narrower than the
     * one behind it, holding sixteen, eight, four and one bead. The tray under the
     * pointer lifts out of the cascade and takes the bright edge with its beads;
     * its neighbours rise less, staggered outwards from it. At rest the one bead in
     * the last tray, the deal, is the bright mark. The slider is the stagger, in ms.
     *
     * The pattern: discrete items (Riffle's answer). Tweens, a stagger by
     * distance, and a hit test on static screen bands taken from the rest pose.
     */

    const STAGES = ["lead", "call", "demo", "deal"];
    const WIDE = [136, 100, 64, 30],
      BEADS = [
        [8, 2],
        [4, 2],
        [2, 2],
        [1, 1],
      ];
    const D = 28,
      PITCH = 40,
      DROP = 14,
      T = 7,
      R = 8,
      B = 2.2,
      BR = 2.6,
      M = 15;
    const LIFT = 14,
      FALL = [1, 0.36, 0.13, 0.05];
    /** World point: a across the flow, b along it. The flow runs down the screen to the right (+x), the width across it (+y). */
    const at = (a, b, z) => [b, a, z];

    /** Tray i at rest: where it sits along the flow and how high, its two rings, and where its beads lie on its top. */
    function tray(i) {
      const w = WIDE[i] / 2,
        b0 = i * PITCH,
        z0 = (STAGES.length - 1 - i) * DROP;
      const [outer, inner] = rings(b0 - D / 2, -w, b0 + D / 2, w, R, B);
      const [cols, rows] = BEADS[i],
        beads = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const a = cols === 1 ? 0 : -w + M + (c * (2 * w - 2 * M)) / (cols - 1);
          beads.push([a, b0 + (rows === 1 ? 0 : (r - 0.5) * 12)]);
        }
      }
      return { w, b0, z0, outer, inner, beads };
    }

    function mount({ stage, svg, read }, value) {
      const bag = disposer();
      let stag = value;
      const N = STAGES.length,
        trays = [];
      for (let i = 0; i < N; i++) trays.push(tray(i));

      // Fitted with the back tray at its full lift, so no pose leaves the frame.
      const C = Cam(45, 0.5, 1.9);
      const ext = [];
      trays.forEach((t, i) => {
        for (const a of [-t.w, t.w])
          for (const b of [t.b0 - D / 2, t.b0 + D / 2])
            ext.push(at(a, b, t.z0), at(a, b, t.z0 + T + (i === 0 ? LIFT : 0)));
      });
      fit(C, ext, 200, 166);
      const P = proj(C),
        front = facing(C);

      // back to front: the widest tray, farthest and highest, first
      const g = mk("g", {}, svg);
      for (const t of trays) {
        t.drop = mk("path", { class: "dash" }, g);
        t.el = solid(g);
        t.dots = t.beads.map(() => flatDot(t.el.g, C, BR, "dot m"));
        t.lift = tween(0);
        t.last = NaN;
      }
      const deal = trays[N - 1].dots[0];
      deal.setAttribute("class", "dot");

      /** Draws tray t at lift z, and skips it when nothing changed. */
      function draw(t, z) {
        if (z === t.last) return;
        t.last = z;
        put(t.el, prism(P, front, t.outer, t.inner, t.z0 + z, t.z0 + T + z));
        // stilts: dashed drops from the tray's left and right edges to the ground, painted behind it
        t.drop.setAttribute(
          "d",
          t.z0 + z < 0.5
            ? ""
            : extremes(P, t.outer)
                .slice(0, 2)
                .map((q) => seg(P(q.u, q.v, t.z0 + z), P(q.u, q.v, 0)))
                .join("")
        );
        t.dots.forEach((el, k) => place(el, P(...at(t.beads[k][0], t.beads[k][1], t.z0 + T + z))));
      }
      trays.forEach((t) => draw(t, 0));
      read.textContent = "rest";

      // hit bands: each tray's REST top plane. The pointer goes to the tray whose plane puts it nearest the tray's middle
      // along the flow, if it is within the tray's width. The planes never move, so a lifting tray cannot flip the choice.
      function hit([x, y]) {
        let best = -1,
          bd = PITCH;
        trays.forEach((t, i) => {
          const [b, a] = unproj(C, x, y, t.z0 + T),
            d = Math.abs(b - t.b0);
          if (d < bd && Math.abs(a) <= t.w + 6) {
            bd = d;
            best = i;
          }
        });
        return best;
      }

      const L = register(stage, (_dt, now) => {
        let moving = false;
        for (const t of trays) {
          draw(t, tval(t.lift, now));
          if (!tdone(t.lift, now)) moving = true;
        }
        return moving;
      });
      bag.add(L.unregister);

      let act = -1;
      /** Lifts tray a out of the cascade (-1 lets them all settle). The stagger spreads out from the tray picked, or the one let go. */
      function setActive(a) {
        if (a === act) return;
        const now = performance.now(),
          from = a >= 0 ? a : act;
        act = a;
        trays.forEach((t, i) => {
          const d = Math.abs(i - from);
          tset(t.lift, a < 0 ? 0 : LIFT * FALL[clamp(Math.abs(i - a), 0, FALL.length - 1)], now, d * stag);
          t.el.sil.classList.toggle("hi", i === a);
          t.dots.forEach((el) => el.setAttribute("class", i === a ? "dot" : "dot m"));
        });
        if (a < 0) deal.setAttribute("class", "dot");
        read.textContent = a < 0 ? "rest" : STAGES[a];
        L.wake();
      }

      bag.add(pointer(stage, { move: (p) => setActive(hit(p)), leave: () => setActive(-1) }));
      bag.add(() => svg.replaceChildren());

      return {
        set: (v) => {
          stag = v;
        },
        destroy: bag.dispose,
      };
    }

    hairline({
      name: "funnel",
      means:
        "Four trays step down, each narrower with fewer beads: the stage under the pointer lifts, its neighbours rising less in turn.",
      rules: [1, 2, 5, 10],
      range: [0, 45, 90],
      tour: [[100, 100], [200, 160], [300, 230], [320, 270], null],
      mount,
    });
  }
}
/** Draws the figure into the element, at rest. */
export function mountDrawnFigure(element, name) {
  const figure = FIGS[name];
  HL.inject(element.getRootNode());
  element.dataset.hairline = name;
  const svg = HL.mk("svg", { viewBox: "0 0 400 320" }, element);
  const handle = figure.mount({ stage: element, svg, read: { textContent: "" } }, figure.range[1]);
  let tour;
  const setPlaying = (isPlaying) => {
    if (isPlaying) tour ??= HL.tour(element, figure.tour);
    else {
      tour?.stop();
      tour = undefined;
    }
  };
  return {
    setPlaying,
    remove: () => {
      setPlaying(false);
      handle.destroy();
      svg.remove();
    },
  };
}
