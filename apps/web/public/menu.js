// The bar's menus. They open and close by themselves as <details>. This adds opening on hover, closing, and the menu on a phone.
(() => {
  const bar = document.querySelector('.bar'), nav = bar?.querySelector('nav'), open = bar?.querySelector('.open');
  if (!nav) return;
  const menus = [...nav.querySelectorAll('details')];
  const wide = matchMedia('(min-width:1101px)'), mouse = matchMedia('(hover:hover) and (pointer:fine)');
  const shut = (except) => { for (const menu of menus) if (menu !== except) menu.open = false; };
  const phone = (on) => {
    bar.classList.toggle('on', on);
    document.documentElement.classList.toggle('held', on);
    open.setAttribute('aria-expanded', String(on));
    open.setAttribute('aria-label', on ? 'Close the menu' : 'Menu');
    if (!on) shut();
  };
  open.addEventListener('click', () => phone(!bar.classList.contains('on')));
  wide.addEventListener('change', () => phone(false));

  // A short wait, so a mouse on its way somewhere else opens nothing, and a small slip closes nothing.
  let timer = 0, opened = 0;
  const soon = (ms, what) => { clearTimeout(timer); timer = setTimeout(what, ms); };
  for (const menu of menus) {
    menu.addEventListener('pointerenter', () => {
      if (!wide.matches || !mouse.matches) return;
      soon(menus.some((other) => other.open) ? 60 : 110, () => { if (!menu.open) opened = performance.now(); shut(menu); menu.open = true; });
    });
    menu.addEventListener('pointerleave', () => { if (wide.matches && mouse.matches) soon(220, () => { menu.open = false; }); });
    // Someone who hovers and then clicks wants it open, so that click doesn't close it.
    menu.querySelector('summary').addEventListener('click', (event) => {
      clearTimeout(timer);
      if (menu.open && performance.now() - opened < 700) event.preventDefault();
    });
  }
  nav.addEventListener('focusout', (event) => { if (wide.matches && event.relatedTarget && !nav.contains(event.relatedTarget)) shut(); });
  nav.addEventListener('click', (event) => { if (event.target.closest('a')) { phone(false); clearTimeout(timer); } });
  document.addEventListener('pointerdown', (event) => { if (wide.matches && !nav.contains(event.target)) shut(); });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const menu = menus.find((one) => one.open);
    if (menu) { menu.open = false; menu.querySelector('summary').focus(); } else if (bar.classList.contains('on')) { phone(false); open.focus(); }
  });
})();
