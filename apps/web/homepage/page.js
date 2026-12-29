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
