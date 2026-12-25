// Runs the homepage: mounts the four figures, lets them take turns, starts the flag, and picks the privacy text that is true right now.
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
