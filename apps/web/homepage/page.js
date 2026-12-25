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
