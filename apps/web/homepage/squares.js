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
