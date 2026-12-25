// Built by homepage/build.mjs. Change the files in homepage/, not this one.
/*! The figures are drawn with Hairline.
MIT License

Copyright (c) 2026 Lucas Marques

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
(() => {
/* hairline kernel sha256:346b48bdef2cdfafd5343eba01494255cf75f9c078e6fcd1aafc62bab62980a1 */
/*
 * HL: everything a figure may call. Read this index; the code under it is the
 * package's src/core, unchanged, and a figure should not need to read it.
 *
 * Every figure is drawn in a 400 × 320 viewBox. World space is x/y on the
 * ground and z up. Plates are filled with the ground colour and painted back
 * to front, so a nearer one covers a farther one: append in that order. At
 * the default camera, Cam(45, 0.5, S), +x runs down to the right and +y down
 * to the left, so the corner with the largest x and y is nearest the viewer:
 * append by ascending x + y, from the far corner (smallest x and y) to it.
 *
 * Camera
 *   Cam(azDeg, k, S)                       a camera: azimuth in degrees, k = sin(elevation) (0.5 is the 2:1 view), S = scale
 *   fit(C, points, cx, cy)                 centres the box of [x, y, z] points on (cx, cy); call it once, before proj
 *                                          it only centres, it never scales: choose S by trying values, with the most extreme pose in points.
 *                                          The six figures use S 1.42 to 2.12; the boxes they fit come out 230 to 310 wide and 180 to 245 tall
 *   proj(C)                                returns P(x, y, z), which gives [sx, sy]
 *   unproj(C, sx, sy, z)                   the world [x, y] under a screen point, on the plane at height z
 *   facing(C)                              returns front(sample): whether a ring sample faces the camera
 * Rounded solids
 *   rrect(u0, v0, u1, v1, r, n)            a rounded rectangle, as a ring of samples {u, v, nu, nv}
 *   circ(R, n)                             a circle, as a ring
 *   rings(x0, y0, x1, y1, r, b)            [ring, inner]: a rounded footprint and its crease ring, inset by b
 *                                          r, the corner radius, is cut to half the shorter side. b, the crease's inset in world units
 *                                          (0.6 to 2.2 in the figures), must stay under half the shorter side or the crease turns inside out
 *   prism(P, front, ring, inner, z0, z1)   {sil, crease}: a solid standing from z0 to z1, as two path strings
 *   ringAt(P, ring, z)                     the ring's points, projected at height z
 *   run(ring, keep)                        the one cyclic run of samples that pass keep
 *   hull(points)                           the convex hull of screen points
 *   extremes(P, ring)                      [left, right, nearest] samples: where dashed drops fall from
 *   fillet(points, radii, n)               rounds every vertex of a closed polygon; returns the new points
 *                                          radii is an array, one radius per vertex, each cut to half its shorter edge; a single number gives NaN.
 *                                          n is the steps round each corner, default 4: each vertex becomes n + 1 points
 *   ghost(P, front, ring, z0, depth)       a reflection's path {d, y0, y1}; reflect() draws it for you
 * Paths and numbers
 *   poly(points)                           a closed path string
 *   open(points)                           an open polyline string
 *   seg(a, b)                              one segment between two screen points [sx, sy], as its own subpath; project world points with P first
 *   clamp(v, a, b)
 *   lerp(a, b, t)
 *   rad(deg)
 *   r2(n)                                  two decimals
 * The continuous clock: one spring per moving number
 *   spring(x, opts)                        at rest on x; write .t to retarget; opts {k, c, m, eps}, default k 100, c 18, m 1
 *   stepS(sp, dt)                          advances by dt seconds; returns whether it is still moving
 * The discrete clock: a 700ms tween on (.32, .72, 0, 1)
 *   tween(v, dur)                          at rest on v; dur defaults to 700 (ms)
 *   tset(tw, to, now, delay)               retargets from where it is, after delay ms: the stagger
 *                                          the same target again does nothing, so calling it on every pointer move is safe
 *   tval(tw, now)                          its value at now
 *   tdone(tw, now)                         whether it has landed
 *   bezier(x1, y1, x2, y2)                 a CSS cubic-bezier, as a function of progress
 *   EASE_LIFT                              the lift curve itself
 *   reducedMotion()                        true when the reader asked for less motion; springs and tweens already land at once
 *   setReducedMotion(on)                   the loop's business, not a figure's
 * Drawing
 *   mk(tag, attrs, parent)                 one svg element: the only way a figure makes a node
 *   solid(parent)                          {g, sil, cr}: a group holding a silhouette path and a crease path
 *   put(solid, paths)                      writes prism()'s {sil, crease} into solid()'s {sil, cr}: sil into sil, crease into cr
 *   flatDot(parent, C, r, cls)             a dot lying on the ground plane; cls is "dot", "dot m" or "dot off"
 *   place(el, point)                       moves a dot or a circle to [sx, sy]
 *   reflect(svg, parent, P, front, ring, z0, depth)   a fading mirror under a solid
 *   fade(svg, y0, y1, a0)                  a vertical fade, as a mask; returns the value for a mask attribute
 * Life
 *   register(stage, tick)                  joins the one frame loop; tick(dt in seconds, now in ms) returns true to ask for another frame; gives {wake, unregister}
 *   pointer(stage, handlers)               {move(point), down(point), leave()}, points in viewBox units; returns its disposer
 *   disposer()                             {add, on, dispose}: collects tear-down, so destroy is bag.dispose
 * The bench's business, not a figure's
 *   css(lightDark)
 *   inject(root)
 *   tour(stage, stops, onStop)             an unseen pointer that walks the stops, [x, y] in viewBox units or null to leave, and gives way to a real one; onStop(i) on each arrival; returns {stop}
 *   LAP                                    the default stops: a diamond around the centre, then a leave
 *
 * Classes, on path, polygon, ellipse and line. They are the whole palette; a
 * figure sets no colour, width or fill of its own.
 *     (none)   filled with the ground colour, medium stroke
 *     sil      the silhouette's stroke        hi    the bright stroke: the only highlight
 *     lo       the dim stroke                 nf    no fill        fo   fill only, no stroke
 *     dash     a dashed guide
 *     dot      a bright dot                   dot m   a medium dot     dot off   a dim dot
 */
var HL = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // packages/hairline/src/core/kernel.ts
  var kernel_exports = {};
  __export(kernel_exports, {
    Cam: () => Cam,
    EASE_LIFT: () => EASE_LIFT,
    LAP: () => LAP,
    bezier: () => bezier,
    circ: () => circ,
    clamp: () => clamp,
    css: () => css,
    disposer: () => disposer,
    extremes: () => extremes,
    facing: () => facing,
    fade: () => fade,
    fillet: () => fillet,
    fit: () => fit,
    flatDot: () => flatDot,
    ghost: () => ghost,
    hull: () => hull,
    inject: () => inject,
    lerp: () => lerp,
    mk: () => mk,
    open: () => open,
    place: () => place,
    pointer: () => pointer,
    poly: () => poly,
    prism: () => prism,
    proj: () => proj,
    put: () => put,
    r2: () => r2,
    rad: () => rad,
    reducedMotion: () => reducedMotion,
    reflect: () => reflect,
    register: () => register,
    ringAt: () => ringAt,
    rings: () => rings,
    rrect: () => rrect,
    run: () => run,
    seg: () => seg,
    setReducedMotion: () => setReducedMotion,
    solid: () => solid,
    spring: () => spring,
    stepS: () => stepS,
    tdone: () => tdone,
    tour: () => tour,
    tset: () => tset,
    tval: () => tval,
    tween: () => tween,
    unproj: () => unproj
  });

  // packages/hairline/src/core/iso.ts
  var clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  var lerp = (a, b, t) => a + (b - a) * t;
  var rad = (d) => d * Math.PI / 180;
  var r2 = (n) => Math.round(n * 100) / 100;
  var poly = (pts) => "M" + pts.map((p) => r2(p[0]) + " " + r2(p[1])).join("L") + "Z";
  var seg = (a, b) => `M${r2(a[0])} ${r2(a[1])}L${r2(b[0])} ${r2(b[1])}`;
  var open = (pts) => pts.length < 2 ? "" : "M" + pts.map((p) => r2(p[0]) + " " + r2(p[1])).join("L");
  var Cam = (azDeg, k, S) => ({ az: rad(azDeg), k, S, ox: 0, oy: 0 });
  function proj(C) {
    const c = Math.cos(C.az), s = Math.sin(C.az), zf = Math.sqrt(1 - C.k * C.k);
    return (x, y, z) => {
      const X = x * c - y * s, Y = x * s + y * c;
      return [C.ox + C.S * X, C.oy + C.S * (Y * C.k - z * zf)];
    };
  }
  function unproj(C, sx, sy, z) {
    const c = Math.cos(C.az), s = Math.sin(C.az), zf = Math.sqrt(1 - C.k * C.k);
    const X = (sx - C.ox) / C.S, Y = ((sy - C.oy) / C.S + z * zf) / C.k;
    return [X * c + Y * s, -X * s + Y * c];
  }
  function fit(C, pts, cx, cy) {
    C.ox = 0;
    C.oy = 0;
    const P = proj(C);
    let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
    for (const p of pts) {
      const q = P(p[0], p[1], p[2]);
      a = Math.min(a, q[0]);
      b = Math.max(b, q[0]);
      c = Math.min(c, q[1]);
      d = Math.max(d, q[1]);
    }
    C.ox = cx - (a + b) / 2;
    C.oy = cy - (c + d) / 2;
  }
  function rrect(u0, v0, u1, v1, r, n = 4) {
    r = Math.max(0, Math.min(r, (u1 - u0) / 2, (v1 - v0) / 2));
    const out = [];
    for (const [cu, cv, a0] of [[u1 - r, v1 - r, 0], [u0 + r, v1 - r, 90], [u0 + r, v0 + r, 180], [u1 - r, v0 + r, 270]])
      for (let k = 0; k <= n; k++) {
        const a = rad(a0 + 90 * k / n), ca = Math.cos(a), sa = Math.sin(a);
        out.push({ u: cu + r * ca, v: cv + r * sa, nu: ca, nv: sa });
      }
    return out;
  }
  function circ(R, n = 96) {
    const out = [];
    for (let k = 0; k < n; k++) {
      const a = k / n * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      out.push({ u: R * ca, v: R * sa, nu: ca, nv: sa });
    }
    return out;
  }
  function hull(input) {
    const pts = input.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const x = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const p of pts) {
      while (lo.length > 1 && x(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop();
      lo.push(p);
    }
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (up.length > 1 && x(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop();
      up.push(p);
    }
    lo.pop();
    up.pop();
    return lo.concat(up);
  }
  var ringAt = (P, ring, z) => ring.map((q) => P(q.u, q.v, z));
  var facing = (C) => {
    const s = Math.sin(C.az), c = Math.cos(C.az);
    return (q) => q.nu * s + q.nv * c >= -1e-6;
  };
  function run(ring, keep) {
    const n = ring.length;
    let s = -1;
    for (let i = 0; i < n; i++) if (keep(ring[i]) && !keep(ring[(i + n - 1) % n])) {
      s = i;
      break;
    }
    if (s < 0) return keep(ring[0]) ? ring.slice() : [];
    const out = [];
    for (let k = 0; k < n && keep(ring[(s + k) % n]); k++) out.push(ring[(s + k) % n]);
    return out;
  }
  function prism(P, front, ring, inner, z0, z1) {
    return {
      sil: poly(hull(ringAt(P, ring, z1).concat(ringAt(P, ring, z0)))),
      crease: inner ? open(ringAt(P, run(inner, front), z1)) : ""
    };
  }
  var rings = (x0, y0, x1, y1, r, b) => [
    rrect(x0, y0, x1, y1, r),
    rrect(x0 + b, y0 + b, x1 - b, y1 - b, Math.max(0.3, r - b))
  ];
  function extremes(P, ring) {
    const pr = ring.map((q) => P(q.u, q.v, 0));
    let a = 0, b = 0, c = 0;
    pr.forEach((p, k) => {
      if (p[0] < pr[a][0]) a = k;
      if (p[0] > pr[b][0]) b = k;
      if (p[1] > pr[c][1]) c = k;
    });
    return [ring[a], ring[b], ring[c]];
  }
  function fillet(pts, rs, n = 4) {
    const m = pts.length, out = [];
    for (let i = 0; i < m; i++) {
      const a = pts[(i + m - 1) % m], p = pts[i], b = pts[(i + 1) % m];
      const la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
      const t = Math.min(rs[i], la / 2, lb / 2);
      const p1 = [p[0] + (a[0] - p[0]) / la * t, p[1] + (a[1] - p[1]) / la * t];
      const p2 = [p[0] + (b[0] - p[0]) / lb * t, p[1] + (b[1] - p[1]) / lb * t];
      for (let k = 0; k <= n; k++) {
        const s = k / n, w = 1 - s;
        out.push([w * w * p1[0] + 2 * w * s * p[0] + s * s * p2[0], w * w * p1[1] + 2 * w * s * p[1] + s * s * p2[1]]);
      }
    }
    return out;
  }
  function ghost(P, front, ring, z0, depth) {
    const f = run(ring, front), lowP = ringAt(P, f, z0 - depth);
    return {
      d: open(lowP) + [f[0], f[f.length - 1]].map((q) => seg(P(q.u, q.v, z0), P(q.u, q.v, z0 - depth))).join(""),
      y0: Math.min(...ringAt(P, f, z0).map((p) => p[1])),
      y1: Math.max(...lowP.map((p) => p[1])) + 2
    };
  }

  // packages/hairline/src/core/motion.ts
  var reduced = false;
  var setReducedMotion = (on) => {
    reduced = on;
  };
  var reducedMotion = () => reduced;
  function spring(x, o = {}) {
    return { x, v: 0, t: x, k: o.k ?? 100, c: o.c ?? 18, m: o.m ?? 1, eps: o.eps ?? 0.01 };
  }
  function stepS(sp, dt) {
    if (reduced) {
      sp.x = sp.t;
      sp.v = 0;
      return false;
    }
    const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = (-sp.k * (sp.x - sp.t) - sp.c * sp.v) / sp.m;
      sp.v += a * h;
      sp.x += sp.v * h;
    }
    if (Math.abs(sp.x - sp.t) < sp.eps && Math.abs(sp.v) < sp.eps * 10) {
      sp.x = sp.t;
      sp.v = 0;
      return false;
    }
    return true;
  }
  function bezier(x1, y1, x2, y2) {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    const X = (u) => ((ax * u + bx) * u + cx) * u;
    const Y = (u) => ((ay * u + by) * u + cy) * u;
    const dX = (u) => (3 * ax * u + 2 * bx) * u + cx;
    return (t) => {
      if (t <= 0) return 0;
      if (t >= 1) return 1;
      let u = t;
      for (let i = 0; i < 8; i++) {
        const e = X(u) - t;
        if (Math.abs(e) < 1e-5) break;
        const d = dX(u);
        if (Math.abs(d) < 1e-6) break;
        u -= e / d;
      }
      if (!(u >= 0 && u <= 1) || Math.abs(X(u) - t) > 1e-4) {
        let lo = 0, hi = 1;
        u = t;
        for (let i = 0; i < 24; i++) {
          if (X(u) < t) lo = u;
          else hi = u;
          u = (lo + hi) / 2;
        }
      }
      return Y(u);
    };
  }
  var EASE_LIFT = bezier(0.32, 0.72, 0, 1);
  var tween = (v, dur = 700) => ({ from: v, to: v, t0: -1e9, dur });
  var tval = (tw, now) => {
    const p = clamp((now - tw.t0) / tw.dur, 0, 1);
    return tw.from + (tw.to - tw.from) * (reduced ? 1 : EASE_LIFT(p));
  };
  var tset = (tw, to, now, delay) => {
    if (tw.to === to) return;
    tw.from = tval(tw, now);
    tw.to = to;
    tw.t0 = now + delay;
  };
  var tdone = (tw, now) => reduced || now >= tw.t0 + tw.dur;

  // packages/hairline/src/core/stage.ts
  var NS = "http://www.w3.org/2000/svg";
  function mk(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) e.setAttribute(k, String(attrs[k]));
    if (parent) parent.appendChild(e);
    return e;
  }
  function solid(parent) {
    const g = mk("g", {}, parent);
    return { g, sil: mk("path", { class: "sil" }, g), cr: mk("path", { class: "nf lo" }, g) };
  }
  var put = (el, s) => {
    el.sil.setAttribute("d", s.sil);
    el.cr.setAttribute("d", s.crease);
  };
  var flatDot = (parent, C, r, cls) => mk("ellipse", { rx: r2(r * C.S), ry: r2(r * C.S * C.k), class: cls }, parent);
  var place = (el, q) => {
    el.setAttribute("cx", String(r2(q[0])));
    el.setAttribute("cy", String(r2(q[1])));
  };
  var fid = 0;
  function fade(svg, y0, y1, a0 = 0.7) {
    const id = "hl-fd" + ++fid, defs = mk("defs", {}, svg);
    const lg = mk("linearGradient", { id: id + "g", gradientUnits: "userSpaceOnUse", x1: 0, y1: r2(y0), x2: 0, y2: r2(y1) }, defs);
    mk("stop", { offset: 0, "stop-color": "#fff", "stop-opacity": a0 }, lg);
    mk("stop", { offset: 1, "stop-color": "#fff", "stop-opacity": 0 }, lg);
    const m = mk("mask", { id, maskUnits: "userSpaceOnUse", x: 0, y: 0, width: 400, height: 320 }, defs);
    mk("rect", { x: 0, y: 0, width: 400, height: 320, fill: `url(#${id}g)` }, m);
    return `url(#${id})`;
  }
  function reflect(svg, parent, P, front, ring, z0, depth) {
    const r = ghost(P, front, ring, z0, depth);
    const gh = mk("g", { class: "ghost", mask: fade(svg, r.y0, r.y1) }, parent);
    mk("path", { d: r.d }, gh);
  }
  var boards = [];
  var byStage = /* @__PURE__ */ new Map();
  var raf = 0;
  var last = 0;
  var io = null;
  var rm = null;
  function frame() {
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1e3));
    last = now;
    let any = false;
    for (const b of boards.slice()) if (b.vis && b.awake) {
      try {
        b.awake = !!b.tick(dt, now);
      } catch (err) {
        b.awake = false;
        setTimeout(() => {
          throw err;
        });
      }
      any = any || b.awake;
    }
    raf = any ? requestAnimationFrame(frame) : 0;
  }
  function wake(b) {
    b.awake = true;
    if (!raf) {
      last = performance.now();
      raf = requestAnimationFrame(frame);
    }
  }
  var onMotion = () => {
    setReducedMotion(!!rm?.matches);
    boards.forEach(wake);
  };
  function start() {
    if (io) return;
    io = new IntersectionObserver((es) => {
      for (const e of es) {
        const set = byStage.get(e.target);
        if (!set) continue;
        for (const b of set) {
          b.vis = e.isIntersecting;
          if (b.vis) wake(b);
        }
      }
    }, { rootMargin: "80px" });
    rm = matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(rm.matches);
    rm.addEventListener("change", onMotion);
  }
  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    io?.disconnect();
    io = null;
    rm?.removeEventListener("change", onMotion);
    rm = null;
  }
  function register(stage, tick) {
    start();
    const b = { stage, tick, vis: false, awake: true };
    boards.push(b);
    const peers = byStage.get(stage);
    if (peers) {
      for (const p of peers) b.vis = p.vis;
      peers.add(b);
      if (b.vis) wake(b);
    } else {
      byStage.set(stage, /* @__PURE__ */ new Set([b]));
      io.observe(stage);
    }
    tick(0, performance.now());
    let gone = false;
    return {
      wake: () => {
        if (!gone) wake(b);
      },
      unregister: () => {
        if (gone) return;
        gone = true;
        boards = boards.filter((x) => x !== b);
        const set = byStage.get(stage);
        if (set) {
          set.delete(b);
          if (!set.size) {
            byStage.delete(stage);
            io?.unobserve(stage);
          }
        }
        if (!boards.length) stop();
      }
    };
  }
  var handlers = /* @__PURE__ */ new WeakMap();
  var touring = /* @__PURE__ */ new WeakMap();
  function pointer(stage, on) {
    handlers.set(stage, on);
    let tm = 0;
    const pt = (e) => {
      const r = stage.getBoundingClientRect();
      return [(e.clientX - r.left) / r.width * 400, (e.clientY - r.top) / r.height * 320];
    };
    const move = (e) => {
      clearTimeout(tm);
      touring.get(stage)?.hold();
      on.move(pt(e), e);
    };
    const down = (e) => {
      clearTimeout(tm);
      touring.get(stage)?.hold();
      if (e.pointerType !== "mouse") stage.releasePointerCapture?.(e.pointerId);
      if (on.down) on.down(pt(e), e);
      else on.move(pt(e), e);
    };
    const leave = (e) => {
      clearTimeout(tm);
      tm = window.setTimeout(() => {
        on.leave(e);
        touring.get(stage)?.release();
      }, e.pointerType === "mouse" ? 0 : 1400);
    };
    stage.addEventListener("pointermove", move);
    stage.addEventListener("pointerdown", down);
    stage.addEventListener("pointerleave", leave);
    return () => {
      clearTimeout(tm);
      if (handlers.get(stage) === on) handlers.delete(stage);
      stage.removeEventListener("pointermove", move);
      stage.removeEventListener("pointerdown", down);
      stage.removeEventListener("pointerleave", leave);
    };
  }
  var LAP = [[128, 150], [200, 118], [272, 150], [200, 206], null];
  var TRAVEL = 900;
  var DWELL = 1200;
  var REST = 1800;
  var RESUME = 1200;
  var STAGGER = 450;
  var GHOST = { pointerType: "ghost" };
  var started = 0;
  function entry([x, y]) {
    const dx = x - 200, dy = y - 160;
    if (!dx && !dy) return [200, 320];
    const k = Math.min(dx ? (dx > 0 ? 200 : -200) / dx : Infinity, dy ? (dy > 0 ? 160 : -160) / dy : Infinity);
    return [200 + dx * k, 160 + dy * k];
  }
  function tour(stage, stops, onStop) {
    let i = 0;
    let wait = RESUME + STAGGER * (started++ % 4);
    let t = -1;
    let at = null;
    let origin = [200, 320];
    let hand = false, keys = stage.contains(stage.ownerDocument.activeElement);
    let gone = false;
    const leave = () => {
      at = null;
      t = -1;
      handlers.get(stage)?.leave(GHOST);
    };
    const tick = (dt) => {
      if (hand || keys || !stops.length) return false;
      if (reducedMotion()) {
        if (at) leave();
        return false;
      }
      if (wait > 0) {
        wait -= dt * 1e3;
        return true;
      }
      const stop2 = stops[i];
      if (stop2 === null) {
        if (at) leave();
        onStop?.(i);
        i = (i + 1) % stops.length;
        wait = REST;
        return true;
      }
      const h = handlers.get(stage);
      if (!h) return true;
      if (t < 0) {
        origin = at ?? entry(stop2);
        t = 0;
      }
      t = Math.min(TRAVEL, t + dt * 1e3);
      const k = EASE_LIFT(t / TRAVEL);
      at = [origin[0] + (stop2[0] - origin[0]) * k, origin[1] + (stop2[1] - origin[1]) * k];
      h.move(at, GHOST);
      if (t < TRAVEL) return true;
      onStop?.(i);
      i = (i + 1) % stops.length;
      t = -1;
      wait = DWELL;
      return true;
    };
    const take = () => {
      at = null;
      t = -1;
    };
    const give = () => {
      if (hand || keys) return;
      i = 0;
      t = -1;
      wait = RESUME;
      board.wake();
    };
    const me = {
      hold: () => {
        hand = true;
        take();
      },
      release: () => {
        if (!hand) return;
        hand = false;
        give();
      }
    };
    const focusIn = () => {
      keys = true;
      take();
    };
    const focusOut = (e) => {
      if (keys && !stage.contains(e.relatedTarget)) {
        keys = false;
        give();
      }
    };
    stage.addEventListener("focusin", focusIn);
    stage.addEventListener("focusout", focusOut);
    touring.set(stage, me);
    const board = register(stage, tick);
    return {
      stop: () => {
        if (gone) return;
        gone = true;
        board.unregister();
        stage.removeEventListener("focusin", focusIn);
        stage.removeEventListener("focusout", focusOut);
        if (touring.get(stage) === me) touring.delete(stage);
        if (at) leave();
      }
    };
  }
  function disposer() {
    let fns = [];
    return {
      add: (fn) => {
        fns.push(fn);
      },
      on: (target, type, fn, opts) => {
        const h = fn;
        target.addEventListener(type, h, opts);
        fns.push(() => target.removeEventListener(type, h, opts));
      },
      dispose: () => {
        const run2 = fns;
        fns = [];
        for (let i = run2.length - 1; i >= 0; i--) run2[i]();
      }
    };
  }

  // packages/hairline/src/core/styles.ts
  var LIGHT = { plate: "#ffffff", hi: "#232327", edge: "#a4a4ac", mid: "#c3c3c9", lo: "#e0e0e4" };
  var DARK = { plate: "#08090a", hi: "#d0d6e0", edge: "#5b5d64", mid: "#3e3e44", lo: "#29292d" };
  var KEYS = ["plate", "hi", "edge", "mid", "lo"];
  var vars = (p) => KEYS.map((k) => `--hl-${k}:var(--hairline-${k},${p[k]});`).join("");
  var EASE = "cubic-bezier(0.5,0,0.1,1)";
  var SVG = ":where([data-hairline]>svg)";
  function css(lightDark) {
    const both = Object.fromEntries(KEYS.map((k) => [k, `light-dark(${LIGHT[k]},${DARK[k]})`]));
    return [
      // the box, and the palette: light unless something below says otherwise
      `:where([data-hairline]){display:block;position:relative;aspect-ratio:5/4;touch-action:pan-y;user-select:none;-webkit-user-select:none;--hl-sw:var(--hairline-stroke,0.9);${vars(LIGHT)}}`,
      // the page's color-scheme
      lightDark ? `:where([data-hairline]){${vars(both)}}` : "",
      // an ancestor that says dark
      `:where(.dark,[data-theme="dark"]) :where([data-hairline]){${vars(DARK)}}`,
      // the figure's own theme option
      `:where([data-hairline][data-hairline-theme="light"]){${vars(LIGHT)}}`,
      `:where([data-hairline][data-hairline-theme="dark"]){${vars(DARK)}}`,
      `:where([data-hairline]:focus-visible){outline:1.5px solid var(--hl-hi);outline-offset:2px}`,
      `${SVG}{position:absolute;inset:0;width:100%;height:100%;display:block}`,
      // Riffle's live region: read, not seen
      `:where([data-hairline]>[data-hairline-live]){position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}`,
      // the drawing: plates are filled with the plate colour and painted back to front
      `${SVG} :where(path,polygon,ellipse,line){fill:var(--hl-plate);stroke:var(--hl-mid);stroke-width:var(--hl-sw);vector-effect:non-scaling-stroke;stroke-linejoin:round;stroke-linecap:round;transition:stroke 260ms ${EASE}}`,
      `${SVG} :where(.nf){fill:none}`,
      `${SVG} :where(.fo){stroke:none}`,
      `${SVG} :where(.sil){stroke:var(--hl-edge)}`,
      `${SVG} :where(.hi){stroke:var(--hl-hi)}`,
      `${SVG} :where(.lo){stroke:var(--hl-lo)}`,
      `${SVG} :where(.dash){stroke-dasharray:1 3}`,
      `${SVG} :where(.dot){stroke:none;fill:var(--hl-hi);transition:fill 260ms ${EASE}}`,
      `${SVG} :where(.dot.m){fill:var(--hl-edge)}`,
      `${SVG} :where(.dot.off){fill:var(--hl-lo)}`,
      `${SVG} :where(.ghost path){fill:none;stroke:var(--hl-mid)}`
    ].join("");
  }
  var done = /* @__PURE__ */ new WeakSet();
  function inject(root) {
    if (done.has(root)) return;
    done.add(root);
    const doc = root.nodeType === 9 ? root : root.ownerDocument;
    const win = doc.defaultView;
    const text = css(!!win?.CSS?.supports?.("color", "light-dark(#000,#fff)"));
    if (win && "adoptedStyleSheets" in root) {
      try {
        const sheet = new win.CSSStyleSheet();
        sheet.replaceSync(text);
        root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
        return;
      } catch {
      }
    }
    const style = doc.createElement("style");
    style.setAttribute("data-hairline-style", "");
    style.textContent = text;
    (root.nodeType === 9 ? doc.head ?? doc.documentElement : root).appendChild(style);
  }
  return __toCommonJS(kernel_exports);
})();
/* /hairline kernel */
const FIGURES = [];
const hairline = (figure) => FIGURES.push(figure);
// Shared by Libertino's figures: solids that lie on their side, and a pointer read on an upright plane.
const VIEW = [Math.SQRT1_2 * Math.sqrt(0.75), Math.SQRT1_2 * Math.sqrt(0.75), 0.5];

/** A rounded solid with its cross-section `ring` in the upright (x, z) plane at (ox, oz), running along y from y0 to y1. */
function slab(P, ring, inner, ox, oz, y0, y1) {
  const at = (q, y) => P(ox + q.u, y, oz + q.v);
  const seen = (q) => q.nu * VIEW[0] + q.nv * VIEW[2] > 0;
  return {
    sil: HL.poly(HL.hull(ring.map((q) => at(q, y0)).concat(ring.map((q) => at(q, y1))))),
    crease: HL.open(HL.run(inner, seen).map((q) => at(q, y1))),
  };
}

/** Reads a screen point as [x, z] on the upright plane at `y`. */
function upright(P, y) {
  const o = P(0, y, 0), px = P(1, y, 0), pz = P(0, y, 1);
  const a = [px[0] - o[0], px[1] - o[1]], b = [pz[0] - o[0], pz[1] - o[1]], det = a[0] * b[1] - a[1] * b[0];
  return ([sx, sy]) => {
    const qx = sx - o[0], qy = sy - o[1];
    return [(qx * b[1] - qy * b[0]) / det, (a[0] * qy - a[1] * qx) / det];
  };
}
(() => {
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
})();
(() => {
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
})();
(() => {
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
})();
(() => {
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
})();
/** The last word: fireworks made of small squares over the night. They go up by themselves, and wherever you press or move. */
function fireworks(stage, still) {
  const GRAVITY = 95, EVERY = 0.62, MOST = 18;
  const PAINTS = [['#ffb000', '#ffe08a', '#ff7a00'], ['#ff6a8f', '#ffc2d2', '#e5322d'], ['#a98df5', '#e0d5ff', '#8a68e8'], ['#67d3a9', '#b6f1db', '#ffe08a'], ['#8fc3ff', '#ffffff', '#5fa3ff']];
  const canvas = stage.appendChild(document.createElement('canvas')), ink = canvas.getContext('2d');
  let cell = 7, w = 0, h = 0, d = 1, shells = [], wait = 0, frame = 0, last = 0, seen = false, paint = 0, moved = 0;

  const burst = (x, y, size = 1) => {
    const colours = PAINTS[(paint += 1) % PAINTS.length], count = Math.round(110 * size), sparks = [];
    for (let i = 0; i < count; i += 1) {
      // two rings and a scatter inside them, so it reads as a flower
      const turn = (i / count) * Math.PI * 26, ring = i % 3 === 0 ? 0.55 : i % 3 === 1 ? 1 : Math.random();
      const speed = 290 * size * ring;
      sparks.push({ x, y, vx: Math.cos(turn) * speed, vy: Math.sin(turn) * speed, colour: colours[i % 3], life: 1.9 + Math.random() * 1.1 });
    }
    shells.push({ sparks, age: 0 });
    if (shells.length > MOST) shells.shift();
  };
  const launch = () => shells.push({ rocket: { x: w * (0.08 + Math.random() * 0.84), y: h, to: h * (0.12 + Math.random() * 0.42) }, age: 0 });
  const square = (x, y, size) => ink.fillRect(Math.round(x / cell) * cell, Math.round(y / cell) * cell, size, size);

  const move = (dt) => {
    wait -= dt;
    if (wait <= 0) { launch(); if (Math.random() < 0.6) launch(); wait = EVERY * (0.5 + Math.random()); }
    for (const shell of [...shells]) {
      shell.age += dt;
      if (shell.rocket) {
        shell.rocket.y -= h * 0.85 * dt;
        if (shell.rocket.y <= shell.rocket.to) { shells.splice(shells.indexOf(shell), 1); burst(shell.rocket.x, shell.rocket.y, 0.8 + Math.random() * 0.6); }
        continue;
      }
      const drag = Math.exp(-1.5 * dt);
      for (const s of shell.sparks) { s.vx *= drag; s.vy = s.vy * drag + GRAVITY * dt; s.x += s.vx * dt; s.y += s.vy * dt; }
    }
    shells = shells.filter((s) => s.rocket || s.age < 3);
  };
  const draw = () => {
    ink.setTransform(d, 0, 0, d, 0, 0);
    ink.clearRect(0, 0, w, h);
    for (const { rocket, sparks, age } of shells) {
      if (rocket) {
        ink.fillStyle = '#ffe08a';
        for (let i = 0; i < 4; i += 1) { ink.globalAlpha = 1 - i * 0.25; square(rocket.x, rocket.y + i * cell * 1.4, cell - 1); }
        continue;
      }
      for (const s of sparks) {
        const left = 1 - age / s.life;
        if (left <= 0) continue;
        ink.globalAlpha = Math.min(1, left * 1.8);
        ink.fillStyle = s.colour;
        square(s.x, s.y, left > 0.35 ? cell - 1 : cell - 3);
      }
    }
    ink.globalAlpha = 1;
  };
  // a full sky at once: what people who asked for less motion see, and what everybody sees first
  const fill = () => {
    shells = [];
    [[0.12, 0.32, 1.1], [0.34, 0.14, 0.7], [0.68, 0.16, 0.8], [0.9, 0.34, 1.2], [0.2, 0.78, 0.8], [0.82, 0.8, 0.9]].forEach(([x, y, size]) => burst(w * x, h * y, size));
    for (let i = 0; i < 26; i += 1) { wait = 9; move(1 / 60); }
    wait = 0.5;
  };
  const tick = (now) => {
    const dt = Math.min(0.04, (now - last) / 1000);
    last = now;
    move(dt);
    draw();
    frame = seen ? requestAnimationFrame(tick) : 0;
  };

  new ResizeObserver(() => {
    w = stage.clientWidth; h = stage.clientHeight; cell = w > 800 ? 10 : 6; d = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(w * d); canvas.height = Math.round(h * d);
    fill();
    draw();
  }).observe(stage);
  if (still) return;
  new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
    if (seen && !frame) { last = performance.now(); frame = requestAnimationFrame(tick); }
  }).observe(stage);
  const at = (e, size) => { const box = canvas.getBoundingClientRect(); burst(e.clientX - box.left, e.clientY - box.top, size); };
  const area = stage.parentElement;
  area.addEventListener('pointerdown', (e) => at(e, 1.4));
  area.addEventListener('pointermove', (e) => {
    moved += Math.hypot(e.movementX, e.movementY);
    if (moved > 260) { moved = 0; at(e, 0.45); }
  });
}
/** The coloured squares behind each scene. One changes shade now and then, and the ones under the pointer light up. */
const HUES = {
  red: ['#ff6a4d', '#e5322d', '#f24a36', '#ff8a6b'],
  blue: ['#8fc3ff', '#5fa3ff', '#b9d9ff', '#3b7bf5'],
  yellow: ['#ffb000', '#ffc53d', '#ffd97a', '#ffa000'],
  green: ['#8fe6c4', '#67d3a9', '#b6f1db', '#3fbf8b'],
  sky: ['#c9b6ff', '#a98df5', '#e0d5ff', '#8a68e8'],
  sand: ['#e9e4d6', '#ddd6c4', '#f1ede2', '#cfc7b1'],
};
function squares(scene, still) {
  const ABOUT = 44, FADE = 900, EVERY = 260, REACH = 1.6;
  const shades = HUES[scene.dataset.field], canvas = document.createElement('canvas'), ink = canvas.getContext('2d');
  canvas.className = 'field';
  scene.prepend(canvas);
  const noise = (a, b) => { const n = Math.sin(a * 127.1 + b * 311.7 + shades.length * 7 + shades[0].length + scene.offsetTop * 0.01) * 43758.5453; return n - Math.floor(n); };
  // mostly the base shade, with a scatter of the other three
  const pick = (n) => (n < 0.62 ? 0 : n < 0.78 ? 1 : n < 0.92 ? 2 : 3);
  let sx = ABOUT, sy = ABOUT, cols = 0, rows = 0, cells = [], frame = 0, seen = false, last = 0, d = 1, at = null;
  const box = ({ x, y }) => {
    const l = Math.round(x * sx), t = Math.round(y * sy);
    ink.fillRect(l, t, Math.round((x + 1) * sx) - l, Math.round((y + 1) * sy) - t);
  };
  const draw = (now) => {
    ink.setTransform(d, 0, 0, d, 0, 0);
    for (const c of cells) {
      ink.globalAlpha = 1;
      ink.fillStyle = shades[c.from];
      box(c);
      const k = Math.min(1, (now - c.since) / FADE);
      ink.globalAlpha = k;
      ink.fillStyle = shades[c.to];
      box(c);
      if (at) {
        ink.globalAlpha = 0.55 * Math.max(0, 1 - Math.hypot(at[0] / sx - c.x - 0.5, at[1] / sy - c.y - 0.5) / REACH);
        ink.fillStyle = '#fff';
        box(c);
      }
    }
    ink.globalAlpha = 0.16;
    ink.fillStyle = '#fff';
    for (let x = 1; x < cols; x += 1) ink.fillRect(Math.round(x * sx), 0, 1, rows * sy);
    for (let y = 1; y < rows; y += 1) ink.fillRect(0, Math.round(y * sy), cols * sx, 1);
  };
  const tick = (now) => {
    if (now - last > EVERY && cells.length) {
      last = now;
      const c = cells[Math.floor(Math.random() * cells.length)];
      c.from = c.to; c.to = pick(Math.random()); c.since = now;
    }
    draw(now);
    frame = seen ? requestAnimationFrame(tick) : 0;
  };
  new ResizeObserver(() => {
    const w = scene.clientWidth, h = scene.clientHeight;
    d = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(w * d); canvas.height = Math.round(h * d);
    cols = Math.round(w / ABOUT); rows = Math.round(h / ABOUT); sx = w / cols; sy = h / rows;
    cells = Array.from({ length: cols * rows }, (_, i) => { const x = i % cols, y = Math.floor(i / cols), s = pick(noise(x + 1, y + 3)); return { x, y, from: s, to: s, since: -FADE }; });
    draw(performance.now());
  }).observe(scene);
  if (still) return;
  new IntersectionObserver(([e]) => {
    seen = e.isIntersecting;
    if (seen && !frame) frame = requestAnimationFrame(tick);
  }).observe(scene);
  scene.addEventListener('pointermove', (e) => { const box = canvas.getBoundingClientRect(); at = [e.clientX - box.left, e.clientY - box.top]; });
  scene.addEventListener('pointerleave', () => { at = null; });
}

/** A picture that arrives in big squares and sharpens, the way a made picture feels. Painted here from a few shapes. */
function painting(canvas, still) {
  const W = 64, H = 48, STEPS = [4, 8, 16, 32, 64], HOLD = 420, REST = 5200;
  const ink = canvas.getContext('2d');
  const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * Math.max(0, Math.min(1, k)));
  const SKY = [[58, 38, 122], [226, 92, 110], [255, 190, 92]], LAND = [[142, 98, 214], [66, 38, 120]];
  const STRIPES = [[229, 50, 45], [255, 244, 224], [36, 86, 230], [255, 176, 0]];
  const colour = (u, v) => {
    const sun = Math.hypot((u - 0.74) * 1.33, v - 0.6), horizon = 0.66 + Math.sin(u * 7) * 0.012;
    const bx = (u - 0.36) * 1.33, by = v - 0.29, r = Math.hypot(bx, by * 0.92);
    if (r < 0.19) {
      const stripe = Math.floor((bx / Math.sqrt(Math.max(0.05, 1 - (by / 0.21) ** 2)) + 0.19) / 0.096);
      return mix(STRIPES[Math.max(0, Math.min(3, stripe))], [40, 12, 40], (bx + 0.05) * 1.6);
    }
    if (Math.abs(bx) < 0.035 && by > 0.24 && by < 0.29) return [92, 48, 24];
    if (Math.abs(Math.abs(bx) - 0.05 + (by - 0.17) * 0.25) < 0.006 && by > 0.16 && by < 0.24) return [60, 30, 40];
    if (v < horizon) return sun < 0.085 ? [255, 240, 190] : mix(v < 0.36 ? mix(SKY[0], SKY[1], v / 0.36) : mix(SKY[1], SKY[2], (v - 0.36) / 0.3), [255, 226, 150], 0.5 - sun * 1.9);
    // rows of lavender run to one point on the horizon
    const depth = (v - horizon) / (1 - horizon), lane = Math.sin(((u - 0.6) / (depth + 0.09)) * 9);
    return mix(LAND[0], LAND[1], lane * 0.5 + 0.3 + depth * 0.25);
  };
  const draw = (n) => {
    const s = W / n;
    for (let y = 0; y < H / s; y += 1) for (let x = 0; x < n; x += 1) {
      ink.fillStyle = `rgb(${colour((x + 0.5) / n, ((y + 0.5) * s) / H).map(Math.round)})`;
      ink.fillRect(x * s, y * s, s, s);
    }
  };
  draw(W);
  if (still) return;
  let timer = 0;
  const step = (i) => { draw(STEPS[i]); timer = setTimeout(() => step((i + 1) % STEPS.length), i === STEPS.length - 1 ? REST : HOLD); };
  new IntersectionObserver(([e]) => { clearTimeout(timer); if (e.isIntersecting) step(0); }, { threshold: 0.4 }).observe(canvas);
}
// Runs the homepage: the figures, squares, pictures, moods, examples, stage and fireworks, and the privacy text that is true right now.
(() => {
  const EACH = 0.5;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  HL.inject(document);
  const shown = [...document.querySelectorAll('[data-figure]')].map((stage) => {
    const figure = FIGURES.find((f) => f.name === stage.dataset.figure);
    stage.setAttribute('data-hairline', figure.name);
    stage.setAttribute('role', 'img');
    stage.setAttribute('aria-label', figure.means);
    const svg = HL.mk('svg', { viewBox: '0 0 400 320', 'aria-hidden': 'true' }, stage);
    figure.mount({ stage, svg, read: { textContent: '' } }, figure.range[1]);
    return { stage, tour: figure.tour, seen: false };
  });

  // One figure moves at a time. When it has gone round once, the next one on screen takes over.
  let lead = null;
  const start = (one) => {
    const playing = HL.tour(one.stage, one.tour, (i) => {
      if (i < one.tour.length - 1) return;
      lead = null;
      playing.stop();
      next(one);
    });
    lead = { one, playing };
  };
  const next = (after) => {
    if (still || lead) return;
    const from = after ? shown.indexOf(after) + 1 : 0;
    const one = shown.map((_, i) => shown[(from + i) % shown.length]).find((s) => s.seen);
    if (one) start(one);
  };
  const watch = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const one = shown.find((s) => s.stage === e.target);
      one.seen = e.isIntersecting;
      if (!one.seen && lead?.one === one) {
        lead.playing.stop();
        lead = null;
      }
    }
    next();
  }, { threshold: EACH });
  shown.forEach((s) => watch.observe(s.stage));

  document.querySelectorAll('[data-fireworks]').forEach((sky) => fireworks(sky, still));
  document.querySelectorAll('[data-field]').forEach((scene) => squares(scene, still));
  document.querySelectorAll('[data-painting]').forEach((canvas) => painting(canvas, still));

  // Runs `step` every `ms` while `el` is on screen. Nothing moves by itself for people who asked for less motion.
  const whileSeen = (el, ms, step) => {
    if (still) return () => {};
    let timer = 0;
    const eye = new IntersectionObserver(([e]) => {
      clearInterval(timer);
      if (e.isIntersecting) timer = setInterval(step, ms);
    }, { threshold: 0.3 });
    eye.observe(el);
    return () => { clearInterval(timer); eye.disconnect(); };
  };

  // Pictures arrive in big squares and sharpen: once when first seen, and again each time a mood is picked.
  const sharpen = (box) => {
    const img = box.querySelector('img'), STEPS = [9, 16, 30, 60, 110], HOLD = 95;
    if (still) return () => {};
    const canvas = document.createElement('canvas'), ink = canvas.getContext('2d');
    let timer = 0;
    const draw = (across) => {
      canvas.width = across; canvas.height = Math.round((across * img.naturalHeight) / img.naturalWidth);
      ink.drawImage(img, 0, 0, canvas.width, canvas.height);
    };
    const cover = () => { draw(STEPS[0]); if (!canvas.isConnected) box.append(canvas); };
    const play = () => {
      if (!img.complete || !img.naturalWidth) return;
      clearInterval(timer);
      cover();
      let i = 0;
      timer = setInterval(() => {
        i += 1;
        if (i < STEPS.length) return draw(STEPS[i]);
        clearInterval(timer);
        canvas.remove();
      }, HOLD);
    };
    const eye = new IntersectionObserver(([e]) => { if (e.isIntersecting && img.naturalWidth) { eye.disconnect(); play(); } }, { threshold: 0.25 });
    const ready = () => { cover(); eye.observe(box); };
    if (img.complete && img.naturalWidth) ready(); else img.addEventListener('load', ready, { once: true });
    return play;
  };
  const again = new Map([...document.querySelectorAll('[data-sharpen]')].map((box) => [box, sharpen(box)]));

  // Moods and examples are tabs. The examples turn by themselves until somebody picks one. The moods turn as the page scrolls.
  document.querySelectorAll('[data-tabs]').forEach((board) => {
    const tabs = [...board.querySelectorAll('[role=tab]')];
    const show = (i) => tabs.forEach((tab, j) => {
      const panel = document.getElementById(tab.getAttribute('aria-controls')), opens = i === j && panel.hidden;
      tab.setAttribute('aria-selected', String(i === j));
      tab.tabIndex = i === j ? 0 : -1;
      panel.hidden = i !== j;
      if (opens) again.get(panel.querySelector('[data-sharpen]'))?.();
    });
    const current = () => tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
    let pick = show;
    if (board.hasAttribute('data-scroll')) {
      const pin = board.firstElementChild, room = () => board.offsetHeight - pin.offsetHeight;
      const start = () => board.getBoundingClientRect().top + scrollY - parseFloat(getComputedStyle(pin).top || 0);
      const follow = () => {
        if (room() < 1) return;
        const i = Math.min(tabs.length - 1, Math.max(0, Math.floor(((scrollY - start()) / room()) * tabs.length)));
        if (i !== current()) show(i);
      };
      // Picking a word moves the page to that word's stretch, so scrolling carries on from there.
      pick = (i) => {
        show(i);
        if (room() > 0) scrollTo({ top: start() + ((i + 0.5) / tabs.length) * room(), behavior: 'instant' });
      };
      addEventListener('scroll', follow, { passive: true });
      addEventListener('resize', follow);
      follow();
      // Fetch every picture shortly before the section arrives, so none is late.
      const near = new IntersectionObserver(([e]) => {
        if (!e.isIntersecting) return;
        near.disconnect();
        board.querySelectorAll('img').forEach((img) => { img.loading = 'eager'; });
      }, { rootMargin: '100% 0px' });
      near.observe(board);
    } else {
      const stop = whileSeen(board, Number(board.dataset.tabs), () => show((current() + 1) % tabs.length));
      const settle = () => { stop(); board.classList.add('picked'); };
      if (still) settle();
      ['pointerenter', 'focusin'].forEach((on) => board.addEventListener(on, settle, { once: true }));
    }
    tabs.forEach((tab, i) => {
      tab.addEventListener('click', () => pick(i));
      tab.addEventListener('keydown', (e) => {
        const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        const next = (to + tabs.length) % tabs.length;
        pick(next);
        tabs[next].focus({ preventScroll: true });
      });
    });
  });

  // Press the star and the whole room jumps.
  const room = document.querySelector('[data-show]');
  let calm = 0;
  room.querySelectorAll('.crowd .px').forEach((fan, i) => fan.style.setProperty('--i', (i * 7) % 11));
  document.querySelector('[data-star]').addEventListener('click', () => {
    room.classList.add('loud');
    clearTimeout(calm);
    calm = setTimeout(() => room.classList.remove('loud'), 2600);
  });

  // The list beside the features marks the one being read.
  const links = [...document.querySelectorAll('.index a')];
  const reading = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) links.forEach((a) => a.toggleAttribute('aria-current', a.hash === `#${e.target.id}`));
  }, { rootMargin: '-45% 0px -50% 0px' });
  document.querySelectorAll('.row').forEach((r) => reading.observe(r));

  const bird = document.querySelector('[data-bird]');
  bird.addEventListener('click', () => {
    bird.classList.remove('hop');
    void bird.offsetWidth;
    bird.classList.add('hop');
  });

  // Monthly or yearly. The choice waits in this tab, so the chat can open on it, even after a login on the way.
  const plan = document.querySelector('.plan-pro');
  const chosen = () => document.querySelector('[name=period]:checked').value;
  document.querySelectorAll('[name=period]').forEach((input) =>
    input.addEventListener('change', () => { plan.dataset.period = chosen(); }),
  );
  plan.dataset.period = chosen();
  document.querySelector('[data-get-pro]').addEventListener('click', () => {
    try { sessionStorage.setItem('libertino.want_pro', chosen()); } catch { /* private windows can refuse; the chat still opens */ }
  });

  const arrive = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add('in');
      arrive.unobserve(e.target);
    }
  }, { rootMargin: '0px 0px -12% 0px' });
  document.querySelectorAll('.reveal').forEach((el) => arrive.observe(el));

  // The page may only promise sealed chats while the server says they are on.
  fetch('https://api.libertino.chat/sealed/status')
    .then((res) => (res.ok ? res.json() : null))
    .then((status) => {
      if (status?.enabled) document.documentElement.dataset.sealed = '';
    })
    .catch(() => {});
})();
})();
