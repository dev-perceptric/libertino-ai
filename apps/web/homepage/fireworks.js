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
