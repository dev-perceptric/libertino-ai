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
