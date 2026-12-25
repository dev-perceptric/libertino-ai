/**
 * The banner's flag: a tricolour of small squares in the wind, crumbling at its free end, like the one in the painting.
 * The pointer blows a dent into it. Drawn on a canvas because it is a thousand squares.
 */
function flag(stage) {
  const COLS = 45, ROWS = 24, STEP = 14, SIZE = 11, SWING = 15;
  const W = COLS * STEP + 90, H = ROWS * STEP + 80, BLOWN = 90;
  const BANDS = [[38, 63, 128], [255, 255, 255], [200, 52, 44]];
  const canvas = stage.appendChild(document.createElement('canvas')), ink = canvas.getContext('2d');
  const still = HL.reducedMotion() || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const noise = (a, b) => { const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return n - Math.floor(n); };

  const cells = [];
  for (let c = 0; c < COLS; c += 1) {
    for (let r = 0; r < ROWS; r += 1) {
      // whole for its first two thirds, then more and more squares are missing
      const worn = Math.max(0, (c / COLS - 0.68) / 0.32), luck = noise(c, r);
      if (luck < worn * 0.86) continue;
      const loose = worn * noise(r, c);
      cells.push({ c, r, band: BANDS[Math.floor((c / COLS) * 3)], drift: loose * loose * 70, size: SIZE * (1 - loose * 0.45) });
    }
  }

  const blow = HL.spring(0), at = [0, 0];
  let t = 1.4, scale = 1;
  const fit = () => {
    const w = stage.clientWidth, d = Math.min(2, devicePixelRatio || 1);
    scale = (w * d) / W;
    canvas.width = Math.round(w * d);
    canvas.height = Math.round((w * d * H) / W);
  };
  const draw = () => {
    ink.setTransform(scale, 0, 0, scale, 0, 0);
    ink.clearRect(0, 0, W, H);
    for (const { c, r, band, drift, size } of cells) {
      // tied at the pole, so the wave grows along the cloth
      const tied = c / COLS, turn = c * 0.21 - t * 2.1 + r * 0.05, wave = Math.sin(turn);
      let x = 10 + c * STEP + drift, y = 40 + r * STEP + wave * SWING * (0.25 + tied) - drift * 0.25;
      if (blow.x > 0.001) {
        const dx = x - at[0], dy = y - at[1], d = Math.hypot(dx, dy) || 1, k = blow.x * Math.max(0, 1 - d / BLOWN) ** 2 * 26;
        x += (dx / d) * k; y += (dy / d) * k;
      }
      // the slope of the cloth is its shading
      const lit = Math.cos(turn) * (0.25 + tied) * 0.2, to = lit > 0 ? 255 : 0;
      // white takes less shade, or it would vanish into the panel
      const k = Math.abs(lit) * (band === BANDS[1] ? 0.2 : 1);
      ink.fillStyle = `rgb(${band.map((v) => Math.round(v + (to - v) * k)).join()})`;
      ink.fillRect(x, y, size, size);
    }
  };

  fit();
  const board = HL.register(stage, (dt) => {
    if (!still) { t += dt; HL.stepS(blow, dt); }
    draw();
    return !still;
  });
  new ResizeObserver(() => { fit(); draw(); board.wake(); }).observe(stage);
  if (still) return;
  stage.addEventListener('pointermove', (e) => {
    const box = canvas.getBoundingClientRect();
    at[0] = ((e.clientX - box.left) / box.width) * W;
    at[1] = ((e.clientY - box.top) / box.height) * H;
    blow.t = 1;
  });
  stage.addEventListener('pointerleave', () => { blow.t = 0; });
}
