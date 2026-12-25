// Runs the homepage: the figures, squares, flag, changing words and examples, and the privacy text that is true right now.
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

  document.querySelectorAll('[data-flag]').forEach(flag);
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

  // Things nobody else should keep, one at a time. The loose strings behind them are cut and drawn again with each one.
  const said = document.querySelector('[data-words]'), strings = document.querySelector('[data-strings]');
  const ENDS = [[0, 60, 350, 190], [0, 120, 940, 190], [1440, 60, 590, 190], [1440, 120, 920, 190], [1440, 230, 1090, 190], [0, 180, 400, 262], [0, 300, 565, 262], [1440, 305, 925, 262], [1440, 300, 1180, 262], [0, 295, 475, 335], [1440, 295, 435, 335], [0, 415, 735, 335], [1440, 415, 1000, 335], [0, 470, 420, 410], [1440, 470, 905, 410], [0, 520, 640, 410], [1440, 510, 1160, 410]];
  ENDS.forEach(([x1, y1, x2, y2], i) => HL.mk('path', { d: `M${x1} ${y1}L${x2} ${y2}`, pathLength: 1, style: `--i:${i % 6}` }, strings));
  if (!still) said.classList.add('cycling');
  whileSeen(said, 2400, () => {
    const now = said.querySelector('.on'), then = now.nextElementSibling ?? said.firstElementChild;
    said.querySelector('.off')?.classList.remove('off');
    now.classList.replace('on', 'off');
    then.classList.add('on');
    strings.classList.remove('cut');
    void strings.getBoundingClientRect();
    strings.classList.add('cut');
  });

  // The examples: tabs that turn by themselves until somebody picks one.
  const tabs = [...document.querySelectorAll('[role=tab]')], board = document.querySelector('[data-tabs]');
  const show = (i) => tabs.forEach((tab, j) => {
    tab.setAttribute('aria-selected', String(i === j));
    tab.tabIndex = i === j ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = i !== j;
  });
  const current = () => tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
  const stop = whileSeen(board, 7000, () => show((current() + 1) % tabs.length));
  const settle = () => { stop(); board.classList.add('picked'); };
  if (still) settle();
  ['pointerenter', 'focusin'].forEach((on) => board.addEventListener(on, settle, { once: true }));
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => show(i));
    tab.addEventListener('keydown', (e) => {
      const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      const next = (to + tabs.length) % tabs.length;
      show(next);
      tabs[next].focus();
    });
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
