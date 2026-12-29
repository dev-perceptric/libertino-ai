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
  orange: ['#ff9a5c', '#ff8038', '#ffb585', '#f2662a'],
  pink: ['#ff8ab8', '#ff9ec4', '#ffb3d1', '#ffcbe0', '#f277a8'],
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
const SPRITES = {"rooster":{"w":23,"h":22,"paths":[{"fill":"#e5322d","d":"M5 0h1v1h-1zM8 0h1v1h-1zM4 1h6v1h-6zM4 2h6v1h-6zM18 6h1v1h-1zM2 7h2v1h-2zM18 7h2v1h-2zM2 8h2v1h-2zM17 8h3v1h-3zM2 9h1v1h-1zM17 9h2v1h-2zM17 10h2v1h-2zM18 11h1v1h-1z"},{"fill":"#14307f","d":"M19 1h2v1h-2zM17 2h2v1h-2zM21 2h1v1h-1zM4 3h5v1h-5zM16 3h2v1h-2zM22 3h1v1h-1zM3 4h7v1h-7zM15 4h2v1h-2zM22 4h1v1h-1zM3 5h1v1h-1zM6 5h4v1h-4zM15 5h1v1h-1zM3 6h7v1h-7zM14 6h2v1h-2zM4 7h7v1h-7zM14 7h2v1h-2zM5 8h7v1h-7zM14 8h2v1h-2zM7 9h9v1h-9zM8 10h9v1h-9zM9 11h9v1h-9zM9 12h2v1h-2zM15 12h3v1h-3zM9 13h3v1h-3zM15 13h3v1h-3zM10 14h7v1h-7zM11 15h6v1h-6zM11 16h5v1h-5zM11 17h3v1h-3z"},{"fill":"#2456e6","d":"M19 2h2v1h-2zM18 3h4v1h-4zM17 4h2v1h-2zM21 4h1v1h-1zM16 5h2v1h-2zM22 5h1v1h-1zM16 6h1v1h-1zM21 6h1v1h-1zM16 7h1v1h-1zM16 8h1v1h-1zM16 9h1v1h-1zM11 12h4v1h-4zM12 13h3v1h-3z"},{"fill":"#ffffff","d":"M20 4h1v1h-1zM4 5h1v1h-1zM19 5h3v1h-3zM19 6h2v1h-2zM22 6h1v1h-1zM20 7h3v1h-3zM4 8h1v1h-1zM21 8h2v1h-2zM4 9h3v1h-3zM22 9h1v1h-1zM4 10h4v1h-4zM4 11h5v1h-5zM5 12h4v1h-4zM5 13h4v1h-4zM6 14h4v1h-4zM7 15h4v1h-4zM8 16h3v1h-3zM9 17h2v1h-2z"},{"fill":"#ffb000","d":"M2 5h1v1h-1zM1 6h2v1h-2zM9 18h1v1h-1zM12 18h1v1h-1zM9 19h1v1h-1zM12 19h1v1h-1zM8 20h2v1h-2zM11 20h2v1h-2zM7 21h1v1h-1zM9 21h2v1h-2zM12 21h2v1h-2z"},{"fill":"#17161c","d":"M5 5h1v1h-1z"},{"fill":"#d9d5ca","d":"M4 12h1v1h-1zM4 13h1v1h-1zM5 14h1v1h-1zM5 15h2v1h-2zM6 16h2v1h-2zM8 17h1v1h-1z"}]},"torch":{"w":13,"h":19,"paths":[{"fill":"#e5322d","d":"M6 0h1v1h-1zM5 1h2v1h-2zM5 2h3v1h-3zM9 2h1v1h-1zM3 3h1v1h-1zM5 3h1v1h-1zM8 3h2v1h-2zM3 4h2v1h-2zM8 4h2v1h-2zM2 5h2v1h-2zM9 5h2v1h-2zM2 6h2v1h-2zM9 6h2v1h-2zM2 7h2v1h-2zM10 7h1v1h-1zM2 8h2v1h-2zM10 8h1v1h-1zM3 9h1v1h-1zM9 9h1v1h-1zM4 10h1v1h-1zM8 10h1v1h-1z"},{"fill":"#ff7a00","d":"M6 3h2v1h-2zM5 4h3v1h-3zM4 5h2v1h-2zM7 5h2v1h-2zM4 6h1v1h-1zM8 6h1v1h-1zM4 7h1v1h-1zM9 7h1v1h-1zM4 8h1v1h-1zM9 8h1v1h-1zM4 9h1v1h-1zM8 9h1v1h-1zM5 10h3v1h-3z"},{"fill":"#ffb000","d":"M6 5h1v1h-1zM5 6h3v1h-3zM5 7h2v1h-2zM8 7h1v1h-1zM5 8h1v1h-1zM5 9h1v1h-1zM4 14h5v1h-5z"},{"fill":"#ffe08a","d":"M7 7h1v1h-1zM6 8h3v1h-3zM6 9h2v1h-2z"},{"fill":"#2456e6","d":"M1 11h11v1h-11zM3 12h7v1h-7zM4 13h5v1h-5zM5 15h3v1h-3zM5 16h3v1h-3zM5 17h3v1h-3zM6 18h1v1h-1z"},{"fill":"#14307f","d":"M2 12h1v1h-1zM10 12h1v1h-1zM3 13h1v1h-1zM9 13h1v1h-1z"}]}};
/** The pixel scenes: small drawings of the things people can make. Each is painted with ordinary shapes on a tiny canvas, then every
 *  dot is pushed to the nearest colour of a short palette, with a checker pattern between two shades. SPRITES comes from pixels.mjs. */
const SCENES = (() => {
  const TAU = Math.PI * 2;
  const paths = new Map();
  const shape = (g, fill, d) => { if (!paths.has(d)) paths.set(d, new Path2D(d)); g.fillStyle = fill; g.fill(paths.get(d)); };
  const box = (g, fill, x, y, w, h) => { g.fillStyle = fill; g.fillRect(x, y, w, h); };
  const oval = (g, fill, x, y, rx, ry = rx, turn = 0) => { g.fillStyle = fill; g.beginPath(); g.ellipse(x, y, rx, ry, turn, 0, TAU); g.fill(); };
  const line = (g, colour, width, ...at) => {
    g.strokeStyle = colour; g.lineWidth = width; g.beginPath(); g.moveTo(at[0], at[1]);
    for (let i = 2; i < at.length; i += 2) g.lineTo(at[i], at[i + 1]);
    g.stroke();
  };
  const fade = (g, x0, y0, x1, y1, ...stops) => {
    const f = g.createLinearGradient(x0, y0, x1, y1);
    stops.forEach((c, i) => f.addColorStop(i / (stops.length - 1), c));
    return f;
  };
  const glow = (g, x, y, r, from, to) => { const f = g.createRadialGradient(x, y, 0, x, y, r); f.addColorStop(0, from); f.addColorStop(1, to); return f; };
  const at = (g, x, y, size, draw, turn = 0) => { g.save(); g.translate(x, y); g.rotate(turn); g.scale(size, size); draw(); g.restore(); };
  const sprite = (g, name, x, y, size = 1, flip = false) => at(g, x, y, size, () => {
    if (flip) { g.translate(SPRITES[name].w, 0); g.scale(-1, 1); }
    SPRITES[name].paths.forEach((p) => shape(g, p.fill, p.d));
  });
  const rand = (n) => { const v = Math.sin(n * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };
  const wrap = (v, n) => ((v % n) + n) % n;

  const shoe = (g, x, y, size) => at(g, x, y, size, () => {
    shape(g, '#f7f3ea', 'M6 14C4 8 10 4 16 5L30 3C36 3 38 8 42 12L62 24C70 29 84 28 92 34C97 38 98 42 97 45L5 45C3 34 8 26 6 14Z');
    shape(g, '#d9d3c6', 'M5 45C4 38 6 33 7 28C22 38 60 40 97 42L97 45Z');
    shape(g, '#2456e6', 'M6 14C4 8 10 4 16 5C16 20 20 30 22 45L5 45C3 34 8 26 6 14Z');
    shape(g, '#14307f', 'M5 45C4 38 6 33 7 29C10 34 15 37 20 38L22 45Z');
    shape(g, '#e5322d', 'M34 45L45 45C43 34 41 24 38 11L34 6C35 20 34 34 34 45ZM50 45L60 45C58 37 56 30 53 20L46 15C49 26 50 36 50 45Z');
    shape(g, '#e5322d', 'M72 27C84 28 94 33 97 41L97 45L82 45C83 38 79 31 72 27Z');
    shape(g, '#a3150f', 'M83 45C84 42 83 40 82 38C88 39 94 41 97 42L97 45Z');
    oval(g, '#14307f', 23, 6.4, 12.5, 3.4, -0.1);
    [[43, 11], [48, 14], [53, 17.4], [58, 20.6], [63, 23.4]].forEach(([a, b]) => line(g, '#ffffff', 2.4, a - 3, b + 6, a + 2.6, b - 1.6));
    shape(g, '#ffffff', 'M3 43L98 43C100 48 97 53 92 53L10 53C4 53 2 49 3 43Z');
    shape(g, '#d9d3c6', 'M3 49L98 49C97 52 95 53 92 53L10 53C6 53 4 52 3 49Z');
    shape(g, '#ffb000', 'M6 52L94 52C93 56 91 57 88 57L12 57C8 57 7 55 6 52Z');
  });

  const palm = (g, x, y, size, trunk, leaf, sway = 0) => at(g, x, y, size, () => {
    shape(g, trunk, 'M-2 0C-1 -20 2 -34 6 -46L9 -45C6 -32 4 -18 3 0Z');
    [-2.7, -2.1, -1.5, -0.9, -0.3, 0.2, 3.1].forEach((a, i) => at(g, 7, -46, 1, () => shape(g, leaf, 'M0 0C8 -6 18 -6 27 3C18 1 8 2 0 0Z'), a + Math.sin(sway + i) * 0.05));
  });

  const car = (g, x, y, size, roll) => at(g, x, y, size, () => {
    oval(g, '#2a1540', 60, 45, 60, 3);
    oval(g, '#ffb000', 20, 11, 25, 3.4, 0.3);
    line(g, '#e5322d', 1.2, -1, 4.6, 40, 17.4);
    box(g, '#f7f3ea', 50, 10, 6, 12);
    sprite(g, 'rooster', 51, -7, 1.12);
    line(g, '#f7f3ea', 2, 86, 20, 77, 7);
    shape(g, '#e5322d', 'M2 34L4 23C12 17 28 17 44 19L76 19C94 19 110 21 117 27C120 30 120 35 118 38L4 38Z');
    shape(g, '#a3150f', 'M2 33L119 33C119 36 119 37 118 38L4 38Z');
    shape(g, '#ff7a5c', 'M6 23C14 19 28 19 44 21L76 21C92 21 104 22 112 26L112 27C90 24 40 22 6 25Z');
    box(g, '#a3150f', 66, 22, 1, 12);
    box(g, '#ffe08a', 114, 27, 4, 4); box(g, '#ffb000', 2, 27, 3, 4);
    [24, 96].forEach((cx) => {
      oval(g, '#17161c', cx, 37, 10); oval(g, '#d9d3c6', cx, 37, 5.4); oval(g, '#17161c', cx, 37, 1.6);
      for (let i = 0; i < 3; i += 1) line(g, '#8d897f', 1.3, cx - Math.cos(roll + i * 1.05) * 5, 37 - Math.sin(roll + i * 1.05) * 5, cx + Math.cos(roll + i * 1.05) * 5, 37 + Math.sin(roll + i * 1.05) * 5);
    });
  });

  // Where the shoe is standing. The same shoe goes in front of each of these.
  const SETS = {
    studio(g, W, H, t) {
      const floor = H * 0.72, x = W / 2;
      box(g, fade(g, 0, 0, W, H, '#ff9d7a', '#f2604a'), 0, 0, W, H);
      box(g, fade(g, 0, floor, 0, H, '#d9412f', '#ff8a6b'), 0, floor, W, H);
      shape(g, '#c93426', `M${x - W * 0.27} ${floor}V${H * 0.34}A${W * 0.27} ${W * 0.27} 0 0 1 ${x + W * 0.27} ${H * 0.34}V${floor}Z`);
      shape(g, fade(g, x, 0, x + W * 0.3, 0, '#ffc53d', '#ff9a3d'), `M${x - W * 0.23} ${floor}V${H * 0.35}A${W * 0.23} ${W * 0.23} 0 0 1 ${x + W * 0.23} ${H * 0.35}V${floor}Z`);
      g.save(); g.beginPath(); g.moveTo(x - W * 0.23, floor); g.lineTo(x - W * 0.23, H * 0.35); g.arc(x, H * 0.35, W * 0.23, Math.PI, TAU); g.lineTo(x + W * 0.23, floor); g.clip();
      at(g, W * 0.8, H * 0.02, W / 176, () => { for (let i = 0; i < 12; i += 1) { const y = 6 + i * 8, sway = Math.sin(t * 0.8 + i * 0.35) * 0.05; at(g, -i * 5, y, 1, () => shape(g, '#f0852e', 'M0 0C-14 -5 -32 -4 -50 6C-32 6 -14 6 0 3Z'), 0.12 + sway); at(g, -i * 5, y, 1, () => shape(g, '#f0852e', 'M0 0C6 10 8 24 4 40C-2 26 -4 12 -3 2Z'), -0.2 + sway); } }, 0.1);
      g.restore();
      const w = W * 0.72, l = x - w / 2;
      box(g, fade(g, l, 0, l + w, 0, '#fff4e0', '#e9b394', '#c93426'), l, H * 0.77, w, H);
      oval(g, '#fff4e0', x, H * 0.77, w / 2, H * 0.055);
      oval(g, '#e9b394', x + W * 0.02, H * 0.775, W * 0.29, H * 0.028);
    },
    beach(g, W, H, t) {
      box(g, fade(g, 0, 0, 0, H * 0.5, '#5fa3ff', '#c4e4ff'), 0, 0, W, H);
      oval(g, '#ffffff', W * 0.24 + Math.sin(t * 0.2) * 3, H * 0.2, W * 0.13, H * 0.035); oval(g, '#ffffff', W * 0.29 + Math.sin(t * 0.2) * 3, H * 0.165, W * 0.07, H * 0.035);
      oval(g, '#ffe08a', W * 0.78, H * 0.2, W * 0.07);
      box(g, fade(g, 0, H * 0.45, 0, H * 0.68, '#1f7fb8', '#5fd6c9'), 0, H * 0.45, W, H * 0.25);
      for (let i = 0; i < 12; i += 1) box(g, '#c4f3ea', wrap(rand(i) * W + t * 3, W), H * (0.48 + rand(i + 40) * 0.14), 7, 1);
      box(g, fade(g, 0, H * 0.66, 0, H, '#ffe9b8', '#eebf78'), 0, H * 0.67 + Math.sin(t) * 1.4, W, H);
      box(g, '#ffffff', 0, H * 0.66 + Math.sin(t) * 1.4, W, 2);
      palm(g, W * 0.93, H * 0.8, W / 118, '#8a4b1f', '#0a7350', t);
      oval(g, '#c98e50', W / 2, H * 0.83, W * 0.31, H * 0.03);
    },
    city(g, W, H, t) {
      box(g, fade(g, 0, 0, 0, H * 0.7, '#14102e', '#4b1f73', '#d6457f'), 0, 0, W, H);
      for (let i = 0; i < 11; i += 1) {
        const w = W * (0.07 + rand(i) * 0.06), x = (i / 10) * W - w / 2, h = H * (0.26 + rand(i + 9) * 0.36);
        box(g, i % 2 ? '#221744' : '#1a1236', x, H * 0.7 - h, w, h);
        for (let k = 0; k < 14; k += 1) if (rand(i * 20 + k + Math.floor(t * 0.5 + rand(k) * 5) * 0.01) > 0.45) box(g, k % 3 ? '#ffd36b' : '#7ff0ff', x + 2 + (k % 3) * (w / 3.4), H * 0.7 - h + 4 + Math.floor(k / 3) * 7, 2, 2);
      }
      box(g, fade(g, 0, H * 0.7, 0, H, '#2a1a50', '#120d28'), 0, H * 0.7, W, H);
      for (let i = 0; i < 9; i += 1) box(g, ['#ff5fa2', '#7ff0ff', '#ffd36b'][i % 3], rand(i + 3) * W, H * (0.73 + rand(i + 70) * 0.24), 10 + rand(i) * 20, 1);
      oval(g, '#ff5fa2', W / 2, H * 0.83, W * 0.37, H * 0.05); oval(g, '#221744', W / 2, H * 0.83, W * 0.34, H * 0.036);
    },
    forest(g, W, H, t) {
      box(g, fade(g, 0, 0, 0, H * 0.8, '#d8f0b0', '#5cb87c', '#1c6b4a'), 0, 0, W, H);
      for (let i = 0; i < 9; i += 1) { const x = rand(i + 5) * W, w = 5 + rand(i) * 8; box(g, i % 2 ? '#1c6b4a' : '#2f8a5e', x, 0, w, H * 0.75); }
      for (let i = 0; i < 3; i += 1) { g.globalAlpha = 0.35; shape(g, '#f6ffd0', `M${W * (0.2 + i * 0.27)} 0h${W * 0.08}L${W * (0.02 + i * 0.27)} ${H * 0.8}h-${W * 0.14}Z`); g.globalAlpha = 1; }
      oval(g, '#0f4a34', W * 0.5, H * 1.02, W * 0.75, H * 0.28); oval(g, '#2f8a5e', W * 0.5, H * 0.95, W * 0.5, H * 0.16); oval(g, '#7fcf6a', W * 0.5, H * 0.87, W * 0.4, H * 0.06);
      oval(g, '#2f8a5e', W / 2, H * 0.835, W * 0.32, H * 0.022);
      for (let i = 0; i < 8; i += 1) box(g, '#f6ffd0', wrap(rand(i) * W + Math.sin(t + i) * 5, W), wrap(rand(i + 30) * H - t * 3, H * 0.75), 1.5, 1.5);
    },
  };
  const product = (set) => (g, W, H, t) => { SETS[set](g, W, H, t); shoe(g, W * 0.19, H * 0.835 - W * 0.356, (W * 0.62) / 100); };

  const drive = (g, W, H, t) => {
    const sea = H * 0.5, road = H * 0.72;
    box(g, fade(g, 0, 0, 0, sea, '#3a1f7a', '#c4417f', '#ff8a5c', '#ffd36b'), 0, 0, W, sea);
    for (let i = 0; i < 16; i += 1) box(g, '#ffe9c4', rand(i) * W, rand(i + 50) * H * 0.2, 1, 1);
    oval(g, '#ffe08a', W * 0.6, sea - 4, H * 0.17); oval(g, '#fff6d8', W * 0.6, sea - 4, H * 0.135);
    [2, 5, 9, 14].forEach((y, i) => box(g, '#ff8a5c', W * 0.3, sea - 6 - y * 1.6 + i * 6, W * 0.6, 1.2));
    const hills = (fill, speed, base, tall) => {
      g.fillStyle = fill; g.beginPath(); g.moveTo(0, sea + 2);
      for (let x = 0; x <= W; x += 4) g.lineTo(x, sea - base - (Math.sin((x + t * speed) * 0.031) + Math.sin((x + t * speed) * 0.067 + 2)) * tall);
      g.lineTo(W, sea + 2); g.fill();
    };
    hills('#a3356f', 2, 6, 7); hills('#6a2668', 4, 1, 5);
    box(g, fade(g, 0, sea, 0, road, '#ff9a6b', '#8a3a86', '#3a1f7a'), 0, sea, W, road - sea);
    for (let i = 0; i < 34; i += 1) { const y = sea + 1 + rand(i + 9) * (road - sea - 3), near = 1 - Math.abs(rand(i) - 0.5); box(g, i % 3 ? '#ffd36b' : '#fff6d8', W * 0.6 + (rand(i) - 0.5) * (18 + (y - sea) * 3.4) + Math.sin(t * 2 + i) * 2, y, 3 + near * 5, 1); }
    box(g, '#2a1540', 0, road - 4, W, 5);
    for (let i = 0; i < 12; i += 1) box(g, '#f7f3ea', wrap(i * 20 - t * 60, 240) - 20, road - 9, 3, 6);
    box(g, '#d9d3c6', 0, road - 10, W, 2);
    [0, 1, 2].forEach((i) => palm(g, wrap(i * 96 - t * 60, 288) - 40, road + 2, 1.5, '#1f0f36', '#1f0f36', t * 2 + i));
    box(g, fade(g, 0, road, 0, H, '#5a3a6e', '#2a1540'), 0, road, W, H - road);
    for (let i = 0; i < 6; i += 1) box(g, '#ffd36b', wrap(i * 44 - t * 110, 264) - 40, H * 0.925, 22, 3);
    car(g, W * 0.17, H * 0.6 + Math.round(Math.sin(t * 9) * 0.6), (W * 0.62) / 120, t * 9);
  };

  const voice = (g, W, H, t) => {
    const x = W / 2, y = H * 0.4;
    box(g, glow(g, x, y, W * 0.75, '#3b6cf5', '#0d1c66'), 0, 0, W, H);
    for (let i = 0; i < 6; i += 1) {
      const r = wrap(i * 18 + t * 16, 108) + 16;
      g.strokeStyle = r > 88 ? '#2f5be0' : r > 56 ? '#5b8bff' : '#8fc3ff'; g.lineWidth = 3;
      [[-0.85, 0.85], [Math.PI - 0.85, Math.PI + 0.85]].forEach(([a, b]) => { g.beginPath(); g.ellipse(x, y, r * 1.12, r, 0, a, b); g.stroke(); });
      g.globalAlpha = 1;
    }
    for (let i = 0; i < 32; i += 1) {
      const loud = Math.abs(Math.sin(t * 3.1 + i * 0.7) * Math.sin(t * 1.3 + i * 0.23)), h = 3 + loud * H * 0.13;
      box(g, i % 4 ? '#8fc3ff' : '#ffb000', (i + 0.2) * (W / 32), H * 0.88 - h / 2, W / 52, h);
    }
    at(g, x, y, H / 164, () => {
      shape(g, '#8d897f', 'M-32 -4H-27V10C-27 26 -16 34 0 34C16 34 27 26 27 10V-4H32V11C32 29 19 39 3 40V56H-3V40C-19 39 -32 29 -32 11Z');
      shape(g, '#d9d3c6', 'M-32 -4H-29V10C-29 28 -16 37 0 38V40C-19 40 -32 29 -32 11Z');
      shape(g, '#8d897f', 'M-20 56H20C22 56 23 58 23 61H-23C-23 58 -22 56 -20 56Z');
      shape(g, fade(g, -20, 0, 20, 0, '#ffffff', '#d9d3c6', '#8d897f'), 'M-20 -26C-20 -40 -11 -46 0 -46C11 -46 20 -40 20 -26V8C20 21 11 27 0 27C-11 27 -20 21 -20 8Z');
      for (let a = -40; a < -6; a += 5) for (let b = -15; b < 17; b += 5) if (Math.hypot(b / 18, (a + 24) / 21) < 1) box(g, '#3b3a43', b, a, 2.4, 2.4);
      box(g, '#e5322d', -20, -5, 40, 6); box(g, '#a3150f', 6, -5, 14, 6);
      sprite(g, 'torch', -5.4, 3, 0.86);
    });
    const on = Math.sin(t * 2) > -0.6;
    box(g, '#17161c', Math.round(W * 0.5) - 17, Math.round(H * 0.045), 34, 13); box(g, on ? '#e5322d' : '#a3150f', Math.round(W * 0.5) - 15, Math.round(H * 0.045) + 2, 30, 9);
    let left = Math.round(W * 0.5) - 10; const up = Math.round(H * 0.045) + 4;
    ['111101101101111', '101111111101101', '', '111101111101101', '1 1 1 1 1', '110101110101101'].forEach((bits) => {
      const wide = bits.includes(' ') ? 1 : 3, dots = bits.replaceAll(' ', '');
      [...dots].forEach((b, k) => b === '1' && box(g, '#fff4e0', left + (k % wide), up + Math.floor(k / wide), 1, 1));
      left += bits ? wide + 1 : 2;
    });
  };

  const song = (g, W, H, t) => {
    const x = W * 0.46, y = H * 0.66, rx = W * 0.33, ry = H * 0.17;
    box(g, fade(g, 0, 0, 0, H, '#2f1b6b', '#8a4fd0', '#ff9ec4'), 0, 0, W, H);
    for (let i = 0; i < 14; i += 1) {
      const high = Math.floor((0.25 + Math.abs(Math.sin(t * 2.2 + i * 0.9)) * 0.45 + Math.abs(Math.sin(t * 3.7 + i * 1.7)) * 0.3) * 9);
      for (let k = 0; k < high; k += 1) box(g, k > 6 ? '#e5322d' : k > 4 ? '#ffb000' : '#67d3a9', (i + 0.12) * (W / 14), H * 0.45 - k * H * 0.044, W / 18, H * 0.03);
    }
    shape(g, '#5a2a14', `M${W * 0.04} ${y + 6}L${W * 0.15} ${H * 0.46}H${W * 0.85}L${W * 0.96} ${y + 6}V${H * 0.91}H${W * 0.04}Z`);
    shape(g, fade(g, 0, H * 0.46, 0, H * 0.84, '#d98a4a', '#a8602c'), `M${W * 0.04} ${H * 0.84}L${W * 0.15} ${H * 0.46}H${W * 0.85}L${W * 0.96} ${H * 0.84}Z`);
    box(g, '#5a2a14', W * 0.04, H * 0.84, W * 0.92, H * 0.1); box(g, '#3a1a0c', W * 0.04, H * 0.92, W * 0.92, H * 0.02);
    box(g, '#17161c', W * 0.1, H * 0.94, 12, 5); box(g, '#17161c', W * 0.83, H * 0.94, 12, 5);
    oval(g, '#5a2a14', x, y + 4, rx + 3, ry + 2); oval(g, '#17161c', x, y, rx, ry);
    [0.88, 0.76, 0.64, 0.52].forEach((k) => { g.strokeStyle = '#3b3a43'; g.lineWidth = 1; g.beginPath(); g.ellipse(x, y, rx * k, ry * k, 0, 0, TAU); g.stroke(); });
    [0, Math.PI].forEach((a) => { g.fillStyle = '#6c6a73'; g.beginPath(); g.moveTo(x, y); g.ellipse(x, y, rx * 0.96, ry * 0.96, 0, a - 0.55 + Math.sin(t * 5) * 0.03, a - 0.25 + Math.sin(t * 5) * 0.03); g.fill(); });
    oval(g, '#ffb000', x, y, rx * 0.38, ry * 0.38);
    g.fillStyle = '#e5322d'; g.beginPath(); g.moveTo(x, y); g.ellipse(x, y, rx * 0.38, ry * 0.38, 0, t * 3, t * 3 + 2.1); g.fill();
    oval(g, '#fff4e0', x, y, 2.4, 1.6);
    oval(g, '#8d897f', W * 0.84, H * 0.56, 9, 5.5); oval(g, '#d9d3c6', W * 0.84, H * 0.55, 6, 3.6);
    line(g, '#d9d3c6', 3, W * 0.84, H * 0.55, W * 0.82, H * 0.7, x + rx * 0.62, y + ry * 0.42); box(g, '#ffffff', x + rx * 0.62 - 4, y + ry * 0.42 - 2, 8, 5);
    oval(g, '#e5322d', W * 0.86, H * 0.78, 5, 3); oval(g, '#fff4e0', W * 0.76, H * 0.79, 3, 2);
    for (let i = 0; i < 5; i += 1) {
      const up = wrap(t * 0.14 + i * 0.2, 1), nx = W * (0.12 + i * 0.19) + Math.sin(t * 1.4 + i * 2) * 6, ny = H * (0.62 - up * 0.66), c = ['#fff4e0', '#ffe08a', '#8fc3ff'][i % 3];
      box(g, c, nx + 5, ny - 12, 2, 13); box(g, c, nx + 13, ny - 14, 2, 13); shape(g, c, `M${nx + 5} ${ny - 12}l10 -3v4l-10 3Z`); oval(g, c, nx + 3.4, ny + 1, 3.6, 2.7); oval(g, c, nx + 11.4, ny - 1, 3.6, 2.7);
    }
  };

  const fruit = (g, x, y, r, turn) => at(g, x, y, r / 20, () => {
    oval(g, '#ff7a00', 0, 0, 20); oval(g, '#ffe08a', 0, 0, 17.4); oval(g, '#ff9a1f', 0, 0, 15.6);
    for (let i = 0; i < 8; i += 1) line(g, '#ffe08a', 1.7, 0, 0, Math.cos((i / 8) * TAU) * 16, Math.sin((i / 8) * TAU) * 16);
    oval(g, '#ffe08a', 0, 0, 2.6);
  }, turn);
  const advert = (g, W, H, t) => {
    const x = W / 2, y = H * 0.53;
    box(g, '#ffc53d', 0, 0, W, H);
    for (let i = 0; i < 12; i += 1) { const a = (i / 12) * TAU + t * 0.12; g.fillStyle = '#ffb000'; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * W, y + Math.sin(a) * W); g.lineTo(x + Math.cos(a + 0.26) * W, y + Math.sin(a + 0.26) * W); g.fill(); }
    fruit(g, W * 0.2, H * 0.3 + Math.sin(t * 1.3) * 4, H * 0.12, t * 0.5); fruit(g, W * 0.82, H * 0.24 + Math.sin(t * 1.1 + 2) * 4, H * 0.095, -t * 0.6);
    const leaf = (lx, ly, a) => at(g, lx, ly, 1.2, () => { shape(g, '#0a7350', 'M0 0C6 -9 18 -11 26 -4C18 4 7 5 0 0Z'); line(g, '#67d3a9', 1, 2, 0, 22, -4); }, a);
    leaf(W * 0.29, H * 0.18, -0.6 + Math.sin(t) * 0.1); leaf(W * 0.74, H * 0.4, 0.4 + Math.sin(t + 1) * 0.1);
    // juice, thrown up behind the can in leaning tongues
    [-1, 1].forEach((side) => at(g, x, H * 0.92, H / 164, () => {
      g.scale(side, 1);
      const w = Math.sin(t * 2.2 + side) * 0.05;
      at(g, 20, 0, 1, () => shape(g, '#ff7a00', 'M-20 20C-10 -20 4 -44 26 -62C34 -68 38 -60 33 -55C24 -42 24 -30 34 -30C46 -30 52 -42 62 -46C69 -48 70 -41 65 -37C54 -26 54 -12 72 -10C84 -8 90 0 96 20Z'), w);
      at(g, 20, 6, 1, () => shape(g, '#ff9a1f', 'M-20 20C-8 -14 6 -34 20 -46C16 -28 20 -18 34 -18C44 -18 46 -22 52 -26C48 -12 56 -2 76 2L84 20Z'), w * 0.6);
      oval(g, '#ff7a00', 60, -66 + Math.sin(t * 3) * 3, 4); oval(g, '#ff7a00', 86, -50 + Math.sin(t * 2.4 + 1) * 3, 3);
    }));
    for (let i = 0; i < 16; i += 1) { const u = wrap(t * 0.45 + rand(i), 1), side = i % 2 ? 1 : -1; oval(g, i % 4 ? '#ff7a00' : '#ffe08a', x + side * W * (0.16 + rand(i + 5) * 0.3) * (0.6 + u * 0.6), H * (0.72 - Math.sin(u * Math.PI) * (0.25 + rand(i + 9) * 0.3)), 1.6 + rand(i) * 2.2); }
    at(g, x, y, H / 164, () => {
      shape(g, '#8d897f', 'M-21 -52H21L26 -44H-26Z'); oval(g, '#d9d3c6', 0, -52, 21, 4); oval(g, '#8d897f', 1, -52, 15, 2.4); oval(g, '#ffffff', 3, -53, 6, 1.6);
      shape(g, fade(g, -27, 0, 27, 0, '#2456e6', '#5b8bff', '#2456e6', '#14307f'), 'M-26 -44H26C27 -44 27 -42 27 -41V40C27 44 23 49 21 50H-21C-23 49 -27 44 -27 40V-41C-27 -42 -27 -44 -26 -44Z');
      shape(g, '#fff4e0', 'M-27 -22C-8 -34 8 -10 27 -22V26C8 38 -8 14 -27 26Z'); shape(g, '#e9c9a0', 'M14 -18C18 -18 22 -19 27 -22V26C22 29 18 30 14 30Z');
      sprite(g, 'torch', -11, -16, 1.7);
      box(g, '#8fc3ff', -21, -42, 3, 14); box(g, '#8fc3ff', -21, 32, 3, 9); box(g, '#ffe08a', -14, 38, 28, 3);
      [[-15, -36], [12, -34], [19, 35], [-9, 33], [17, -39], [-23, 29]].forEach(([a, b], i) => { box(g, '#c4e4ff', a, b + ((t * 1.5 + i) % 4), 2, 3); });
    });
    g.fillStyle = '#ff9a1f'; g.beginPath(); g.moveTo(0, H);
    for (let i = 0; i <= 44; i += 1) g.lineTo((i / 44) * W, H * 0.86 + Math.sin(i * 1.3 - t * 2.6) * 4);
    g.lineTo(W, H); g.fill();
    fruit(g, W * 0.24, H * 0.87 + Math.sin(t * 1.6) * 2, H * 0.105, 0.4);
    [[0.7, 0.86], [0.82, 0.9]].forEach(([a, b], i) => at(g, W * a, H * b + Math.sin(t * 1.8 + i) * 2, 1, () => { box(g, '#c4e4ff', -9, -9, 18, 18); box(g, '#ffffff', -9, -9, 18, 3); box(g, '#ffffff', -9, -9, 3, 18); box(g, '#8fc3ff', 3, 3, 6, 6); }, 0.3 - i * 0.7));
  };

  const film = (g, W, H, t) => {
    const lx = W * 0.6, ly = H * 0.3, a = t * 0.75;
    box(g, fade(g, 0, 0, 0, H * 0.75, '#0b1030', '#1b2f6b', '#4a6fa8'), 0, 0, W, H);
    for (let i = 0; i < 40; i += 1) if (Math.sin(t * 2 + i * 3) > -0.7) box(g, '#dbe8ff', rand(i) * W, rand(i + 60) * H * 0.4, 1, 1);
    oval(g, '#fff6d8', W * 0.2, H * 0.18, H * 0.085); oval(g, '#142452', W * 0.232, H * 0.165, H * 0.075);
    [[0.2, 0.42, 0.2], [0.86, 0.5, 0.24], [0.45, 0.55, 0.26]].forEach(([cx, cy, w], i) => { const px = wrap(cx * W + t * (2 + i), W * 1.5) - W * 0.25; oval(g, '#2c4582', px, H * cy, W * w, H * 0.035); oval(g, '#2c4582', px + W * 0.05, H * (cy - 0.03), W * w * 0.55, H * 0.04); });
    // the beam swings round: wide when it points at us, thin when it points away
    [0, Math.PI].forEach((turn) => {
      const way = Math.cos(a + turn), front = Math.sin(a + turn), long = way * W, thick = H * (0.05 + Math.max(0, front) * 0.16);
      g.globalAlpha = 0.35 + Math.max(0, front) * 0.4; shape(g, '#cfe0ff', `M${lx} ${ly - 2}L${(lx + long).toFixed(1)} ${(ly - thick).toFixed(1)}V${(ly + thick * 1.3).toFixed(1)}L${lx} ${ly + 2}Z`); g.globalAlpha = 1;
    });
    paths.size > 900 && paths.clear();
    shape(g, '#101a3a', `M${W * 0.36} ${H * 0.86}C${W * 0.44} ${H * 0.72} ${W * 0.52} ${H * 0.68} ${W * 0.62} ${H * 0.69}C${W * 0.76} ${H * 0.7} ${W * 0.9} ${H * 0.74} ${W} ${H * 0.72}V${H}H${W * 0.36}Z`);
    shape(g, '#2a3d6b', `M${W * 0.47} ${H * 0.74}C${W * 0.52} ${H * 0.69} ${W * 0.6} ${H * 0.68} ${W * 0.68} ${H * 0.7}L${W * 0.6} ${H * 0.75}Z`);
    at(g, lx, H * 0.7, H / 164, () => {
      shape(g, fade(g, -14, 0, 14, 0, '#ffffff', '#d9d3c6', '#7f86a8'), 'M-14 0L-9 -54H9L14 0Z');
      shape(g, '#e5322d', 'M-13 -11L-11.6 -26H11.6L13 -11ZM-10.6 -37L-9.4 -50H9.4L10.6 -37Z'); shape(g, '#a3150f', 'M3 -11L3 -26H11.6L13 -11ZM3 -37L3 -50H9.4L10.6 -37Z');
      box(g, '#17161c', -12, -57, 24, 3); box(g, '#ffe08a', -6, -68, 12, 11); box(g, '#fff6d8', -3, -66, 6, 8); box(g, '#17161c', -1, -68, 1, 11);
      shape(g, '#e5322d', 'M-9 -68H9L0 -78Z'); box(g, '#17161c', -0.6, -83, 1.6, 6); box(g, '#ffb000', -2, -33, 4, 6); box(g, '#5a2a14', -3.4, -8, 7, 8);
      box(g, '#d9d3c6', 20, -10, 22, 13); shape(g, '#a3150f', 'M17 -10L31 -20L45 -10Z'); box(g, '#ffb000', 25, -6, 5, 5); box(g, '#ffb000', 34, -6, 5, 5);
    });
    const wave = (fill, base, tall, speed, long) => { g.fillStyle = fill; g.beginPath(); g.moveTo(0, H); for (let x = 0; x <= W + 2; x += 2) g.lineTo(x, H * base + Math.sin(x * long + t * speed) * tall + Math.sin(x * long * 2.3 - t * speed * 0.7) * tall * 0.5); g.lineTo(W, H); g.fill(); };
    wave('#2c5aa0', 0.79, 2.6, 1.2, 0.07); wave('#1d4283', 0.83, 3, -1.4, 0.055);
    at(g, W * 0.24, H * 0.83 + Math.sin(t * 1.4) * 2.6, 1, () => {
      sprite(g, 'rooster', -14, -25, 0.8); box(g, '#d9d3c6', 5, -40, 1.6, 40); shape(g, '#fff4e0', 'M8 -39C20 -32 24 -20 22 -9H8Z'); shape(g, '#e5322d', 'M8 -20H22.6L22 -9H8Z');
      shape(g, '#8a4b1f', 'M-22 -6H28L20 7H-14Z'); shape(g, '#d98a4a', 'M-22 -6H28L26.6 -3H-20.6Z');
    }, Math.sin(t * 1.4 + 1) * 0.07);
    wave('#142f66', 0.88, 3, 1.7, 0.05); wave('#0d1f4a', 0.94, 3, -1.2, 0.045);
    for (let i = 0; i < 14; i += 1) box(g, '#8fc3ff', wrap(rand(i) * W + t * 4, W), H * (0.82 + rand(i + 20) * 0.15), 5, 1);
  };

  const perfume = (g, W, H, t) => {
    const x = W / 2, floor = H * 0.76, k = H / 110;
    box(g, fade(g, 0, 0, W, H, '#ffd7c2', '#ff9ec4', '#a97be0'), 0, 0, W, H);
    oval(g, '#ffe9b8', W * 0.24, H * 0.3, H * 0.2);
    const ray = Math.sin(t * 0.5) * W * 0.14;
    [0.1, 0.32, 0.54].forEach((u) => { g.globalAlpha = 0.45; shape(g, '#fff4e0', `M${(W * u + ray).toFixed(1)} 0h${W * 0.09}l${W * 0.34} ${H}h-${W * 0.16}Z`); g.globalAlpha = 1; });
    box(g, fade(g, 0, floor, 0, H, '#fff4e0', '#e0b8d8'), 0, floor, W, H);
    line(g, '#d9b0c8', 1, 0, H * 0.86, W * 0.3, H * 0.81, W * 0.52, H * 0.9, W, H * 0.8); line(g, '#d9b0c8', 1, W * 0.6, H, W * 0.74, H * 0.88);
    oval(g, '#c98ac0', x + 14 * k, floor + 8 * k, 27 * k, 4 * k);
    at(g, x, floor + 8 * k, k, () => {
      shape(g, fade(g, -20, 0, 20, 0, '#fff4e0', '#ffc27a', '#ff8a6b'), 'M-20 -40C-20 -44 -18 -46 -14 -46H14C18 -46 20 -44 20 -40V-4C20 -1 18 0 15 0H-15C-18 0 -20 -1 -20 -4Z');
      shape(g, fade(g, 0, -30, 0, 0, '#ff9a3d', '#e5322d'), `M-16 ${-29 + Math.sin(t * 1.5) * 0.8}C-6 ${-31 + Math.sin(t * 1.5) * 2} 6 ${-27 - Math.sin(t * 1.5) * 2} 16 ${-29 - Math.sin(t * 1.5) * 0.8}V-4H-16Z`);
      box(g, '#ffffff', -17, -42, 3, 36); box(g, '#ffe9b8', 14, -41, 2, 34); box(g, '#fff4e0', -9, -26, 18, 15); sprite(g, 'torch', -4.2, -25.4, 0.7);
      box(g, '#c98a2c', -7, -52, 14, 6); box(g, '#ffe08a', -7, -52, 4, 6); box(g, '#17161c', -9, -67, 18, 15); box(g, '#6c6a73', -7, -66, 3, 13);
    });
    if (paths.size > 900) paths.clear();
    for (let i = 0; i < 12; i += 1) { const u = wrap(t * (0.07 + rand(i) * 0.05) + rand(i + 3), 1); at(g, W * (rand(i + 11) * 1.1 - 0.05) + Math.sin(t * 1.2 + i) * 8, H * (u * 1.2 - 0.1), 0.7 + rand(i + 8) * 0.6, () => shape(g, i % 3 ? '#ff5f8a' : '#fff0f4', 'M0 0C3 -6 10 -6 12 0C9 4 3 4 0 0Z'), t * 1.4 + i * 2); }
  };

  // One street, two times of day. `night` goes from 0 to 1.
  const street = (night) => (g, W, H, t) => {
    const dark = typeof night === 'function' ? night(t) : night, mix = (a, b) => { const n = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), p = n(a), q = n(b); return `rgb(${p.map((v, i) => Math.round(v + (q[i] - v) * dark))})`; };
    const ground = H * 0.8, k = H / 110, x = W * 0.5;
    box(g, fade(g, 0, 0, 0, ground, mix('#7fc4ff', '#0b1030'), mix('#e3f4ff', '#33307a')), 0, 0, W, H);
    if (dark < 0.6) { oval(g, '#ffffff', W * 0.18 + wrap(t * 2, 30), H * 0.16, 13 * k, 4 * k); oval(g, '#ffffff', W * 0.86 - wrap(t, 20), H * 0.1, 11 * k, 3.4 * k); }
    if (dark > 0.4) { for (let i = 0; i < 26; i += 1) if (Math.sin(t * 2 + i * 4) > -0.6) box(g, '#fff6d8', rand(i) * W, rand(i + 60) * H * 0.42, 1, 1); oval(g, '#fff6d8', W * 0.87, H * 0.16, 7 * k); }
    [[0, 0.24, 0.5], [0.76, 0.26, 0.56]].forEach(([l, w, h], i) => {
      box(g, mix(i ? '#ffd9a0' : '#c9b6ff', i ? '#4a3560' : '#2f2a63'), W * l, ground - H * h, W * w, H * h); box(g, mix('#a3150f', '#2a1540'), W * l - 2, ground - H * h - 4 * k, W * w + 4, 5 * k);
      for (let n = 0; n < 6; n += 1) box(g, mix('#5fa3ff', n % 4 === 1 ? '#221d4a' : '#ffd36b'), W * l + (6 + (n % 2) * 17) * k, ground - H * h + (7 + Math.floor(n / 2) * 17) * k, 9 * k, 10 * k);
    });
    box(g, mix('#fff4e0', '#5a4070'), x - 42 * k, ground - 78 * k, 84 * k, 78 * k); box(g, mix('#0a7350', '#0d3a3a'), x - 45 * k, ground - 82 * k, 90 * k, 6 * k);
    [-32, -7, 18].forEach((l) => { box(g, mix('#d9b98c', '#3a2550'), x + (l - 1) * k, ground - 71 * k, 16 * k, 18 * k); box(g, mix('#8fc3ff', '#ffd36b'), x + l * k, ground - 70 * k, 14 * k, 16 * k); box(g, mix('#d9b98c', '#3a2550'), x + (l + 6.4) * k, ground - 70 * k, 1.4 * k, 16 * k); });
    box(g, mix('#8a4b1f', '#3a1f3a'), x - 38 * k, ground - 32 * k, 76 * k, 32 * k);
    box(g, mix('#c4e4ff', '#ffe08a'), x - 34 * k, ground - 28 * k, 42 * k, 22 * k); box(g, mix('#8fc3ff', '#ffc53d'), x + 14 * k, ground - 28 * k, 18 * k, 28 * k); box(g, '#ffb000', x + 16 * k, ground - 13 * k, 2 * k, 3 * k);
    [-29, -18, -7].forEach((l, i) => { oval(g, ['#d98a4a', '#e5322d', '#c98e50'][i], x + (l + 2) * k, ground - 9 * k, 5 * k, 3.4 * k); });
    for (let i = 0; i < 10; i += 1) shape(g, mix(i % 2 ? '#ffffff' : '#e5322d', i % 2 ? '#c8b4d0' : '#a3150f'), `M${x + (-42 + i * 8.4) * k} ${ground - 43 * k}h${8.4 * k}v${11 * k}a${4.2 * k} ${4.2 * k} 0 0 1 -${8.4 * k} 0Z`);
    const lamp = W * 0.17; box(g, '#17161c', lamp, ground - 46 * k, 2 * k, 46 * k); box(g, '#17161c', lamp - 4 * k, ground - 48 * k, 10 * k, 2 * k);
    box(g, mix('#fff4e0', '#ffe08a'), lamp - 2.6 * k, ground - 57 * k, 7 * k, 9 * k);
    if (dark > 0.4) { g.globalAlpha = 0.3; shape(g, '#ffb000', `M${lamp - 3 * k} ${ground - 48 * k}h${8 * k}l${13 * k} ${54 * k}h-${34 * k}Z`); g.globalAlpha = 1; }
    box(g, mix('#d9d3c6', '#3a3560'), 0, ground, W, H); box(g, mix('#8d897f', '#1d1a3c'), 0, ground + 7 * k, W, H);
    if (dark > 0.4) for (let i = 0; i < 9; i += 1) box(g, '#ffc53d', x + (-34 + rand(i) * 68) * k, ground + (9 + rand(i + 9) * 12) * k, 10 * k, 1);
    const b = W * 0.78; [0, 17].forEach((o) => { g.strokeStyle = '#17161c'; g.lineWidth = 1.6 * k; g.beginPath(); g.arc(b + o * k, ground - 3 * k, 6.4 * k, 0, TAU); g.stroke(); });
    line(g, '#2456e6', 1.8 * k, b, ground - 3 * k, b + 5 * k, ground - 13 * k, b + 14 * k, ground - 13 * k, b + 8 * k, ground - 3 * k, b, ground - 3 * k); line(g, '#2456e6', 1.8 * k, b + 17 * k, ground - 3 * k, b + 13 * k, ground - 17 * k, b + 17 * k, ground - 18 * k);
    if (paths.size > 900) paths.clear();
  };

  const cake = (g, W, H, t) => {
    const x = W / 2, table = H * 0.76, k = H / 130;
    box(g, '#8fe6c4', 0, 0, W, H); for (let i = 0; i < 12; i += 1) box(g, '#6fd8b0', i * (W / 12), 0, W / 24, H);
    [[0.02, 0], [0.5, 1]].forEach(([l, n]) => { for (let i = 0; i < 7; i += 1) { const u = (i + 0.5) / 7, bx = W * (l + u * 0.5), by = H * (0.05 + Math.sin(u * Math.PI) * 0.1); shape(g, ['#e5322d', '#ffb000', '#2456e6', '#ffffff'][(i + n) % 4], `M${bx - 5 * k} ${by}h${10 * k}l${-5 * k + Math.sin(t * 2 + i) * 1.2} ${12 * k}Z`); } });
    box(g, '#fff4e0', 0, table, W, H); for (let i = 0; i < 16; i += 1) { box(g, '#ff9ec4', i * (W / 16), table + 5 * k, W / 32, 7 * k); box(g, '#ff9ec4', (i + 0.5) * (W / 16), table + 12 * k, W / 32, 7 * k); }
    at(g, x, table + 6 * k, k, () => {
      oval(g, '#c9a98c', 3, 1, 50, 6); shape(g, '#ffffff', 'M-10 -6H10L18 0H-18Z'); oval(g, '#ffffff', 0, -9, 48, 6); oval(g, '#d9d3c6', 0, -7, 47, 5); oval(g, '#ffffff', 0, -10, 47, 5);
      const tier = (y, r, h, body, side, top) => { box(g, body, -r, y - h, r * 2, h); oval(g, body, 0, y, r, r * 0.12); box(g, side, r * 0.45, y - h, r * 0.55, h + r * 0.06); oval(g, top, 0, y - h, r, r * 0.13); for (let i = 0; i < 9; i += 1) oval(g, top, -r + (i + 0.5) * (r / 4.5), y - h + 2 + (i % 3) * 2, r / 8.6, 4 + (i % 2) * 2.4); };
      tier(-11, 38, 24, '#ff9ec4', '#e8709f', '#ffffff'); tier(-37, 26, 20, '#ffe08a', '#e0b050', '#5a2a14');
      for (let i = 0; i < 12; i += 1) box(g, ['#e5322d', '#2456e6', '#67d3a9'][i % 3], -34 + rand(i) * 66, -26 + rand(i + 9) * 14, 2, 3);
      [-15, 0, 15].forEach((cx, i) => { box(g, ['#2456e6', '#e5322d', '#2456e6'][i], cx - 1.6, -72, 3.6, 13); const f = Math.sin(t * 8 + i * 2); shape(g, '#ff7a00', `M${cx - 3} -74C${cx - 4} -79 ${cx + f} -80 ${cx + f} -84C${cx + 4} -80 ${cx + 5} -77 ${cx + 3} -74Z`); box(g, '#ffe08a', cx - 1, -77, 2.4, 3); });
      [-21, -8, 8, 21].forEach((cx) => { oval(g, '#e5322d', cx, -59, 4); box(g, '#ffc4c0', cx - 2, -61, 1.4, 1.4); });
    });
    for (let i = 0; i < 26; i += 1) at(g, wrap(rand(i) * W + Math.sin(t + i) * 5, W), wrap(rand(i + 40) * H + t * (9 + rand(i) * 9), H), 1, () => box(g, ['#e5322d', '#ffb000', '#2456e6', '#ffffff'][i % 4], -1.5, -1, 3, 2), t * 3 + i);
    if (paths.size > 900) paths.clear();
  };

  const whale = (g, W, H, t) => {
    const x = W * 0.48, y = H * 0.6 + Math.sin(t * 0.8) * 2.6, k = H / 130;
    box(g, fade(g, 0, 0, 0, H, '#2a1f66', '#7a4fb8', '#ff9ec4', '#ffd9b0'), 0, 0, W, H);
    for (let i = 0; i < 34; i += 1) if (Math.sin(t * 1.6 + i * 3) > -0.7) box(g, '#fff6d8', rand(i) * W, rand(i + 60) * H * 0.45, 1, 1);
    oval(g, '#fff6d8', W * 0.84, H * 0.2, 13 * k);
    const cloud = (cx, cy, r, c) => { oval(g, c, cx, cy, r * 1.7, r * 0.5); oval(g, c, cx - r * 0.5, cy - r * 0.35, r * 0.7, r * 0.5); oval(g, c, cx + r * 0.4, cy - r * 0.45, r * 0.8, r * 0.6); };
    [[0.1, 0.36, 12], [0.62, 0.3, 9]].forEach(([a, b, r], i) => cloud(wrap(a * W + t * (2 + i), W * 1.3) - W * 0.15, H * b, r * k, '#b98ae0'));
    at(g, x, y, k, () => {
      // the town
      const roofs = [[-34, 15, 12, '#fff4e0', '#e5322d'], [-20, 24, 12, '#8fc3ff', '#14307f'], [-7, 16, 13, '#ffe08a', '#a3150f'], [7, 32, 10, '#fff4e0', '#2456e6'], [18, 19, 13, '#ff9ec4', '#a3150f'], [32, 12, 11, '#8fe6c4', '#14307f']];
      roofs.forEach(([l, h, w, wall, roof], i) => { box(g, wall, l, -22 - h, w, h + 8); shape(g, roof, `M${l - 2} ${-22 - h}L${l + w / 2} ${-31 - h}L${l + w + 2} ${-22 - h}Z`); for (let n = 0; n < Math.floor(h / 8); n += 1) { box(g, '#ffb000', l + 2.4, -19 - h + n * 8, 3, 4); box(g, i % 2 ? '#ffb000' : '#5a4a9a', l + w - 5.4, -19 - h + n * 8, 3, 4); } });
      [[-39, 0.7], [46, 0.8], [2, 0.6]].forEach(([l, z]) => { box(g, '#5a2a14', l, -22, 2, 8); oval(g, '#0a7350', l + 1, -26, 5 * z + 1, 7 * z); });
      const tail = Math.sin(t * 1.2) * 0.12;
      at(g, -60, -4, 1, () => shape(g, '#1f3f8f', 'M14 8C2 4 -8 -6 -12 -18C-20 -18 -30 -24 -32 -32C-22 -33 -14 -30 -9 -25C-6 -32 0 -37 9 -38C9 -29 3 -21 -4 -18C2 -10 14 -8 24 -8Z'), tail);
      shape(g, '#2f5fc4', 'M-62 -8C-40 -22 -10 -23 20 -20C50 -18 72 -8 73 8C74 26 48 36 16 35C-20 34 -46 18 -62 4Z');
      shape(g, '#7fcf6a', 'M-46 -14C-20 -23 30 -22 56 -11C40 -13 -20 -14 -46 -14Z');
      shape(g, '#dbe8ff', 'M73 10C72 27 46 36 16 35C-6 34 -24 29 -38 20C0 26 48 24 73 10Z'); [22, 27, 31].forEach((a, i) => line(g, '#8fb4e8', 1, -14 + i * 10, a, 20 + i * 8, a + 2 - i, 62 - i * 6, a - 8));
      at(g, 10, 20, 1, () => shape(g, '#1f3f8f', 'M0 0C-4 12 -16 22 -30 24C-26 12 -18 2 -8 -4Z'), Math.sin(t * 1.2 + 1) * 0.14);
      oval(g, '#17161c', 52, 6, 2.8); box(g, '#ffffff', 52, 4, 1.4, 1.4); oval(g, '#ff9ec4', 49, 14, 4, 2);
    });
    [[0.2, 0.93, 20], [0.55, 0.98, 24], [0.9, 0.92, 19]].forEach(([a, b, r], i) => cloud(wrap(a * W - t * (3 + i), W * 1.4) - W * 0.2, H * b, r * k, i % 2 ? '#ffffff' : '#ffe3ec'));
    if (paths.size > 900) paths.clear();
  };

  const rocket = (g, W, H, t) => {
    const x = W / 2, k = H / 130, y = H * 0.44 + Math.sin(t * 1.7) * 2, shake = Math.sin(t * 40) * 0.5;
    box(g, fade(g, 0, 0, 0, H, '#0d1c66', '#1f4fdc', '#6fa8ff'), 0, 0, W, H);
    for (let i = 0; i < 40; i += 1) { const s = 14 + rand(i) * 40; box(g, '#dbe8ff', rand(i + 4) * W, wrap(rand(i + 60) * H + t * s, H), 1, 1 + s / 12); }
    oval(g, '#ffe08a', W * 0.84, H * 0.2, 13 * k); oval(g, '#ffc53d', W * 0.81, H * 0.18, 3 * k); oval(g, '#ffc53d', W * 0.87, H * 0.24, 2.4 * k); at(g, W * 0.84, H * 0.2, k, () => { g.strokeStyle = '#ff9ec4'; g.lineWidth = 2.4; g.beginPath(); g.ellipse(0, 0, 21, 5, -0.35, -0.35, Math.PI + 0.35); g.stroke(); });
    oval(g, '#e5532d', W * 0.13, H * 0.34, 7 * k); oval(g, '#a3150f', W * 0.145, H * 0.35, 5 * k, 3 * k);
    // smoke rolls out below, in three sizes of puff
    const puff = (list, c, dy) => list.forEach(([a, r], i) => oval(g, c, x + a * k + Math.sin(t * 2 + i) * 2, H * 1.01 + dy * k + Math.sin(t * 3 + i * 2) * 1.4, r * k));
    puff([[-76, 24], [-48, 27], [-20, 22], [20, 22], [48, 27], [76, 24]], '#ffb4a0', -8); puff([[-70, 21], [-40, 23], [-12, 20], [14, 20], [42, 23], [70, 21]], '#ffffff', -1);
    const f = Math.abs(Math.sin(t * 9)) * 6;
    at(g, x + shake, y, k, () => {
      shape(g, '#e5322d', `M-14 34C-18 50 -8 ${62 + f} 0 ${74 + f}C8 ${62 + f} 18 50 14 34Z`); shape(g, '#ffb000', `M-10 34C-13 48 -5 ${54 + f} 0 ${64 + f}C5 ${54 + f} 13 48 10 34Z`); shape(g, '#fff4e0', `M-5 34C-7 42 -2 ${48 + f} 0 ${52 + f}C2 ${48 + f} 7 42 5 34Z`);
      shape(g, '#ffb000', 'M-15 6C-28 12 -32 26 -30 38L-14 30Z'); shape(g, '#ff7a00', 'M15 6C28 12 32 26 30 38L14 30Z');
      shape(g, fade(g, -18, 0, 18, 0, '#ffffff', '#f7f3ea', '#d9d3c6', '#8d9ab8'), 'M0 -56C14 -44 19 -26 19 -6C19 10 16 22 12 31H-12C-16 22 -19 10 -19 -6C-19 -26 -14 -44 0 -56Z');
      shape(g, '#e5322d', 'M0 -56C8 -49 13 -41 15.6 -31H-15.6C-13 -41 -8 -49 0 -56Z'); shape(g, '#a3150f', 'M0 -56C8 -49 13 -41 15.6 -31H6C6 -41 4 -49 0 -56Z'); shape(g, '#e5322d', 'M-14.6 24H14.6L12 31H-12Z');
      oval(g, '#14307f', 0, -13, 11); oval(g, '#8fc3ff', 0, -13, 8.6); g.save(); g.beginPath(); g.arc(0, -13, 8.6, 0, TAU); g.clip(); sprite(g, 'rooster', -9.4, -21, 0.72); g.restore();
      sprite(g, 'torch', -5.4, 3, 0.9); shape(g, '#14307f', 'M-9 31H9L11 36H-11Z');
    });
    if (paths.size > 900) paths.clear();
  };

  // Single objects for the coloured cards, in shades of the card's own colour.
  const THINGS = {
    bag(g, t, [, mid, deep, pale]) {
      shape(g, deep, 'M-26 34H34L40 40H-20Z');
      g.strokeStyle = '#17161c'; g.lineWidth = 4; g.beginPath(); g.ellipse(0, -18, 14, 18, 0, Math.PI, TAU); g.stroke();
      shape(g, '#ffffff', 'M-30 -20H30L34 38H-34Z'); shape(g, pale, 'M14 -20H30L34 38H18Z'); box(g, '#17161c', -16, -14, 4, 4); box(g, '#17161c', 12, -14, 4, 4);
      sprite(g, 'torch', -12, -8, 1.9); at(g, 38, -26 + Math.sin(t * 2) * 2, 1, () => { oval(g, '#17161c', 0, 0, 13); [[-5, -1, 0, 4], [0, 4, 7, -5]].forEach((p) => line(g, '#ffffff', 3, ...p)); }); void mid;
    },
    phone(g, t, [, mid, deep, pale]) {
      shape(g, deep, 'M-18 46H34L40 50H-12Z'); shape(g, '#17161c', 'M-24 -46C-24 -50 -22 -52 -18 -52H18C22 -52 24 -50 24 -46V44C24 48 22 50 18 50H-18C-22 50 -24 48 -24 44Z');
      box(g, pale, -20, -45, 40, 88); box(g, mid, -20, -4, 40, 47); oval(g, '#ffffff', 5, -20, 9); shape(g, deep, 'M-20 20L-6 2L6 16L12 10L20 18V43H-20Z');
      shape(g, '#ffffff', 'M-6 -4L10 5L-6 14Z'); box(g, '#ffffff', -16, 34, 32, 3); box(g, '#17161c', -16, 34, 6 + wrap(t * 4, 26), 3);
      [[36, -24, 0], [-38, 4, 1.4]].forEach(([x, y, o]) => at(g, x, y - wrap(t * 5 + o * 9, 16), 1.5, () => shape(g, '#17161c', 'M0 7C-9 1 -7 -6 -3 -6C-1 -6 0 -4 0 -3C0 -4 1 -6 3 -6C7 -6 9 1 0 7Z')));
    },
    cup(g, t, [, mid, deep, pale]) {
      oval(g, deep, 6, 38, 50, 9); oval(g, '#ffffff', 0, 33, 46, 9); oval(g, pale, 0, 32, 32, 5);
      g.strokeStyle = '#ffffff'; g.lineWidth = 7; g.beginPath(); g.ellipse(30, 4, 13, 12, 0, 0, TAU); g.stroke();
      shape(g, '#ffffff', 'M-30 -16H30C31 14 22 32 8 33H-8C-22 32 -31 14 -30 -16Z'); shape(g, pale, 'M12 -16H30C31 14 22 32 8 33H2C12 26 14 8 12 -16Z'); oval(g, '#d9d3c6', 0, -16, 30, 7); oval(g, '#8a4b1f', 0, -14.6, 26, 5); oval(g, '#d98a4a', -8, -14, 9, 1.8);
      sprite(g, 'torch', -14, -2, 1.3); [-12, 0, 12].forEach((x, i) => { for (let k = 0; k < 7; k += 1) box(g, '#17161c', x + Math.sin(k * 0.9 + t * 2 + i) * 3, -28 - k * 4, 3, 4); });
    },
    guitar(g, t, [, mid, deep, pale]) {
      at(g, 0, 4, 1.06, () => {
        shape(g, deep, 'M-14 6C-28 8 -28 48 4 48C36 48 34 8 20 6Z'); box(g, '#17161c', -5, -66, 10, 60); box(g, '#ffffff', -8, -72, 16, 14); [-69, -64].forEach((y) => { box(g, '#17161c', -12, y, 4, 3); box(g, '#17161c', 8, y, 4, 3); });
        shape(g, '#ffffff', 'M0 -14C-18 -14 -18 0 -14 6C-28 10 -28 44 0 44C28 44 28 10 14 6C18 0 18 -14 0 -14Z'); shape(g, pale, 'M4 44C28 43 28 10 14 6C18 0 18 -14 2 -14C12 -8 10 2 8 6C20 12 20 38 4 44Z');
        oval(g, '#17161c', 0, 8, 8.4); box(g, '#17161c', -10, 29, 20, 4); box(g, '#17161c', -5, -20, 10, 20);
        [-3, 0, 3].forEach((x, i) => line(g, i === 1 ? mid : pale, 1, x, -60, x + Math.sin(t * 16 + i) * 0.7, -10, x, 30));
      }, 0.5);
    },
    camera(g, t, [, mid, deep, pale]) {
      shape(g, deep, 'M-32 34H40L46 40H-26Z'); [[-15, -32, 17], [15, -30, 14]].forEach(([x, y, r], i) => { oval(g, '#17161c', x, y, r); oval(g, '#ffffff', x, y, r - 4); for (let k = 0; k < 3; k += 1) oval(g, '#17161c', x + Math.cos(t * 1.6 + k * 2.1 + i) * (r - 9), y + Math.sin(t * 1.6 + k * 2.1 + i) * (r - 9), 2.6); });
      box(g, '#ffffff', -34, -16, 56, 44); box(g, pale, 6, -16, 16, 44); shape(g, '#17161c', 'M22 0L42 -12V24L22 12Z'); box(g, '#17161c', -28, -8, 18, 12); box(g, mid, -26, -6, 14, 8); if (Math.sin(t * 4) > 0) oval(g, '#17161c', 14, -8, 3);
      sprite(g, 'torch', -8, 0, 1.2); [[-20, 28, -34, 50], [-4, 28, -4, 50], [10, 28, 26, 50]].forEach((p) => line(g, '#17161c', 4, ...p));
    },
    globe(g, t, [, mid, deep, pale]) {
      oval(g, deep, 6, 46, 34, 6); box(g, '#17161c', -3, 32, 6, 10); oval(g, '#17161c', 0, 44, 22, 4.4); g.strokeStyle = '#17161c'; g.lineWidth = 4; g.beginPath(); g.arc(0, -4, 38, -1.1, 2.0); g.stroke();
      oval(g, '#ffffff', 0, -4, 32); g.save(); g.beginPath(); g.arc(0, -4, 32, 0, TAU); g.clip();
      [0, 1].forEach((i) => at(g, wrap(t * 9 + i * 76, 152) - 76, -4, 1, () => { shape(g, mid, 'M-22 -20C-10 -28 4 -24 6 -14C2 -6 -8 -8 -8 2C-2 8 0 18 -8 26C-16 20 -14 8 -20 0C-28 -6 -28 -14 -22 -20Z'); shape(g, mid, 'M18 -26C30 -26 38 -16 34 -6C28 -2 24 -8 18 -6C22 4 28 14 20 22C12 14 12 2 10 -8C10 -18 12 -24 18 -26Z'); }));
      g.globalAlpha = 0.5; oval(g, pale, 26, 2, 16, 34, 0.3); g.globalAlpha = 1; g.restore();
    },
  };
  const POPS = { yellow: ['#ffc21f', '#e08a00', '#c97a00', '#ffe9a8'], red: ['#ff5747', '#d4221c', '#c22a1f', '#ffc4b8'], green: ['#6fe0b4', '#1c9a6c', '#37b286', '#c9f7e4'], pink: ['#ff9ec4', '#e0558e', '#e26a9c', '#ffdcea'], sky: ['#b9a2ff', '#6f4fd8', '#8a6cf0', '#e4dbff'], orange: ['#ff9a3d', '#d45f00', '#e07416', '#ffd9b0'] };
  const thing = (name, hue) => ({
    colours: [...POPS[hue], '#ffffff', '#17161c', '#e5322d', '#2456e6', '#ffb000', '#ff7a00', '#ffe08a', '#14307f', '#a3150f', '#d9d3c6', '#8a4b1f', '#d98a4a'],
    draw(g, W, H, t) { box(g, POPS[hue][0], 0, 0, W, H); at(g, W / 2, H * 0.52, H / 132, () => THINGS[name](g, t, POPS[hue])); },
  });

  const C = (list) => list.split(' ').map((c) => `#${c}`);
  const SHOE = 'f7f3ea d9d3c6 2456e6 14307f e5322d a3150f ffb000 ffffff';
  const SPRITE = '17161c ffffff e5322d a3150f ff7a00 ffb000 ffe08a 2456e6 14307f 8fc3ff';
  const STREET = `${SPRITE} 7fc4ff b5dcff e3f4ff 0b1030 1d1c50 33307a c9b6ff ffd9a0 4a3560 2f2a63 2a1540 ffd36b fff6d8 fff4e0 5a4070 0a7350 0d3a3a 8a4b1f 3a1f3a c4e4ff d98a4a d9d3c6 8d897f 3a3560 1d1a3c d9b98c 5fa3ff ffc53d c8b4d0 7c5a5c a87a5a`;
  const all = {
    photo: { colours: C(`${SHOE} ff9d7a f9805f f2604a d9412f c93426 ffc53d ff9a3d f0852e fff4e0 e9b394`), draw: product('studio') },
    beach: { colours: C(`${SHOE} 5fa3ff 8fc3ff c4e4ff ffe08a 1f7fb8 3fa9c0 5fd6c9 c4f3ea ffe9b8 f6d498 eebf78 c98e50 0a7350 8a4b1f`), draw: product('beach') },
    city: { colours: C(`${SHOE} 14102e 2f1750 4b1f73 90327a d6457f 221744 1a1236 ffd36b 7ff0ff ff5fa2 2a1a50 120d28`), draw: product('city') },
    forest: { colours: C(`${SHOE} d8f0b0 9ad496 5cb87c 2f8a5e 1c6b4a 0f4a34 7fcf6a f6ffd0`), draw: product('forest') },
    video: { colours: C(`${SPRITE} 3a1f7a 7f307c c4417f ff8a5c ffd36b fff6d8 a3356f 6a2668 8a3a86 2a1540 1f0f36 5a3a6e f7f3ea d9d3c6 ff7a5c 8d897f`), draw: drive },
    voice: { colours: C(`${SPRITE} 0d1c66 1836a0 2850d0 3b6cf5 2f5be0 5b8bff d9d3c6 8d897f 3b3a43 fff4e0`), draw: voice },
    song: { colours: C(`17161c ffffff e5322d ffb000 2f1b6b 5c359e 8a4fd0 c477ca ff9ec4 67d3a9 5a2a14 3a1a0c d98a4a a8602c 3b3a43 6c6a73 fff4e0 8d897f d9d3c6 ffe08a 8fc3ff`), draw: song },
    advert: { colours: C(`${SPRITE} ffc53d ff9a1f 5b8bff d9d3c6 8d897f fff4e0 e9c9a0 c4e4ff 0a7350 67d3a9`), draw: advert },
    film: { colours: C(`${SPRITE} 0b1030 13204e 1b2f6b 334f8a 4a6fa8 dbe8ff fff6d8 142452 2c4582 101a3a 2a3d6b d9d3c6 7f86a8 5a2a14 2c5aa0 1d4283 142f66 0d1f4a 8a4b1f d98a4a fff4e0 93a8d4 6c86bd cfe0ff`), draw: film },
    perfume: { colours: C(`${SPRITE} ffd7c2 ffb9c3 ff9ec4 d48dd2 a97be0 ffe9b8 fff4e0 e0b8d8 d9b0c8 c98ac0 ffc27a ff8a6b ff9a3d c98a2c 6c6a73 ff5f8a fff0f4`), draw: perfume },
    day: { colours: C(STREET), draw: street(0) },
    night: { colours: C(STREET), draw: street(1) },
    evening: { colours: C(STREET), draw: street((t) => Math.min(1, Math.max(0, Math.sin(t * 0.62) * 2.4 + 0.5))) },
    cake: { colours: C('8fe6c4 6fd8b0 e5322d ffb000 2456e6 ffffff fff4e0 ff9ec4 e8709f ffe08a e0b050 5a2a14 c9a98c d9d3c6 ff7a00 67d3a9 ffc4c0'), draw: cake },
    whale: { colours: C(`${SPRITE} 2a1f66 52378f 7a4fb8 bd77be ff9ec4 ffbcba ffd9b0 fff6d8 b98ae0 1f3f8f 2f5fc4 dbe8ff 8fb4e8 7fcf6a fff4e0 8fe6c4 5a4a9a 5a2a14 0a7350 ffe3ec`), draw: whale },
    rocket: { colours: C(`${SPRITE} 0d1c66 1636a0 1f4fdc 477cee 6fa8ff dbe8ff ffc53d ff9ec4 e5532d ffb4a0 fff4e0 f7f3ea d9d3c6 8d9ab8`), draw: rocket },
  };
  Object.entries({ bag: 'yellow', phone: 'red', cup: 'green', guitar: 'pink', camera: 'sky', globe: 'orange' }).forEach(([name, hue]) => { all[name] = thing(name, hue); });
  return all;
})();

/** Shows one scene. It moves while it is on screen, twelve pictures a second, and holds still for people who asked
 *  for less motion. The function it gives back makes the picture arrive again, in big squares that sharpen. */
function scene(canvas, still) {
  const EVERY = 1000 / 12, SPREAD = 26, START = 2.4, STEPS = [9, 16, 28, 52, 90];
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v / 15 - 0.5) * SPREAD);
  const { colours, draw } = SCENES[canvas.dataset.scene], W = canvas.width, H = canvas.height;
  const small = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = small.getContext('2d', { willReadFrequently: true }), ink = canvas.getContext('2d');
  const rgb = colours.map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
  const known = new Int16Array(32768).fill(-1);
  const nearest = (r, gr, b) => {
    const key = ((r >> 3) << 10) | ((gr >> 3) << 5) | (b >> 3);
    if (known[key] < 0) {
      let best = 1e9;
      rgb.forEach((c, i) => { const far = (c[0] - r) ** 2 * 0.9 + (c[1] - gr) ** 2 * 1.5 + (c[2] - b) ** 2 * 0.7; if (far < best) { best = far; known[key] = i; } });
    }
    return rgb[known[key]];
  };
  const tiny = document.createElement('canvas');
  let coarse = STEPS.length;
  const hold = (v) => (v < 0 ? 0 : v > 255 ? 255 : v | 0);
  const paint = (t) => {
    g.globalAlpha = 1;
    draw(g, W, H, t);
    const picture = g.getImageData(0, 0, W, H), d = picture.data;
    for (let y = 0, i = 0; y < H; y += 1) for (let x = 0; x < W; x += 1, i += 4) {
      const n = BAYER[(y & 3) * 4 + (x & 3)], c = nearest(hold(d[i] + n), hold(d[i + 1] + n), hold(d[i + 2] + n));
      d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = 255;
    }
    ink.putImageData(picture, 0, 0);
    if (!STEPS[coarse]) return;
    const across = STEPS[coarse], down = Math.round((across * H) / W);
    ink.imageSmoothingEnabled = false;
    tiny.width = across; tiny.height = down;
    tiny.getContext('2d').drawImage(small, 0, 0, across, down);
    ink.drawImage(tiny, 0, 0, W, H);
    coarse += 1;
  };
  paint(START);
  if (still) return () => {};
  let timer = 0, clock = START;
  new IntersectionObserver(([e]) => {
    clearInterval(timer);
    if (e.isIntersecting) timer = setInterval(() => { if (!document.hidden && canvas.checkVisibility({ visibilityProperty: true })) paint((clock += EVERY / 1000)); }, EVERY);
  }).observe(canvas);
  return () => { coarse = 0; paint(clock); };
}
// Runs the homepage: the figures, squares, scenes, typed ideas, tabs, model list, stage and fireworks.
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
  const arrive = new Map([...document.querySelectorAll('[data-scene]')].map((canvas) => [canvas, scene(canvas, still)]));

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

  // Moods and examples are tabs. The examples turn by themselves until somebody picks one. The moods turn as the page scrolls.
  document.querySelectorAll('[data-tabs]').forEach((board) => {
    const tabs = [...board.querySelectorAll('[role=tab]')];
    const show = (i) => tabs.forEach((tab, j) => {
      const panel = document.getElementById(tab.getAttribute('aria-controls')), opens = i === j && panel.hidden;
      tab.setAttribute('aria-selected', String(i === j));
      tab.tabIndex = i === j ? 0 : -1;
      panel.hidden = i !== j;
      if (opens) arrive.get(panel.querySelector('[data-scene]'))?.();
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

  // The box under the headline types out one idea after another.
  const typed = document.querySelector('[data-typed]'), ideas = JSON.parse(typed.dataset.typed);
  const LETTER = 38, READ = 60;
  let idea = 0, letters = ideas[0].length, rest = READ;
  whileSeen(typed, LETTER, () => {
    if (rest > 0) { rest -= 1; return; }
    if (letters >= ideas[idea].length) { idea = (idea + 1) % ideas.length; letters = 0; }
    letters += 1;
    typed.textContent = ideas[idea].slice(0, letters);
    if (letters === ideas[idea].length) rest = READ;
  });

  // The chats take turns in the headline.
  const who = document.querySelector('[data-who]'), chats = [...who.children];
  let chat = 0;
  whileSeen(who, 2400, () => {
    chats[chat].classList.remove('on');
    chat = (chat + 1) % chats.length;
    chats[chat].classList.add('on');
  });

  // The model list shows one kind at a time. Typing looks through all of them, and so does picking a maker.
  const library = document.querySelector('[data-library]'), find = library.querySelector('input');
  const kinds = [...library.querySelectorAll('button')], makers = [...document.querySelectorAll('[data-makers] button')], names = [...library.querySelectorAll('.names li')].map((li) => ({ li, words: li.textContent.toLowerCase().replaceAll('\u00a0', ' ') }));
  const list = (kind, maker = '') => {
    const wanted = find.value.trim().toLowerCase(), from = wanted ? 'all' : kind;
    let found = 0;
    names.forEach(({ li, words }) => {
      const fits = (from === 'all' || li.dataset.kind === from) && (!maker || li.dataset.maker === maker) && words.includes(wanted);
      li.hidden = !fits;
      found += Number(fits);
    });
    kinds.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === from)));
    makers.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.maker === maker)));
    library.querySelector('.none').hidden = found > 0;
  };
  kinds.forEach((b) => b.addEventListener('click', () => { find.value = ''; list(b.dataset.kind); }));
  makers.forEach((b) => b.addEventListener('click', () => {
    find.value = '';
    if (b.getAttribute('aria-pressed') === 'true') return list('video');
    list('all', b.dataset.maker);
    if (library.getBoundingClientRect().top > innerHeight * 0.55) library.scrollIntoView();
  }));
  find.addEventListener('input', () => list('video'));
  list('video');

  // The prices follow the amount people pick. One credit is one cent.
  const pay = document.querySelector('#pricing'), put = (el, n) => { el.textContent = n.toLocaleString('en-US'); };
  const priced = () => {
    const dollars = Number(pay.querySelector('[name=amount]:checked').value);
    pay.querySelectorAll('[data-dollars]').forEach((el) => put(el, dollars));
    put(pay.querySelector('[data-credits]'), dollars * 100);
    pay.querySelectorAll('[data-each]').forEach((el) => put(el, Math.floor((dollars * 100) / el.dataset.each)));
  };
  pay.addEventListener('change', priced);
  priced();

  const reveal = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add('in');
      reveal.unobserve(e.target);
    }
  }, { rootMargin: '0px 0px -12% 0px' });
  document.querySelectorAll('.reveal').forEach((el) => reveal.observe(el));
})();
})();
