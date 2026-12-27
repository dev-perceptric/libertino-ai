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
