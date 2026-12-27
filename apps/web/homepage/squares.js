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
