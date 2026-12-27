// Libertino's paper, ink and square corners, small enough to sit inside someone else's app.
export const APP_LOOK = `
:root{--paper:#fbfaf5;--ink:#17161c;--soft:#6c6a73;--edge:#cfcbbf;--a:#1f4fd8;--b:#e0a526;--c:#d4221c}
:root[data-theme=dark]{--paper:#1c1b21;--ink:#f3f1ea;--soft:#a9a6b0;--edge:#3b3942}
*{box-sizing:border-box}
body{margin:0;color:var(--ink);font:15px/1.5 Inter,system-ui,sans-serif;background:transparent}
#root{display:grid;align-items:start;gap:12px;padding:2px}
#root.many{grid-template-columns:repeat(auto-fill,minmax(280px,1fr))}
.card{margin:0;background:var(--paper);border:1px solid var(--edge);border-radius:6px;overflow:hidden}
.card img,.card video{display:block;width:100%;max-height:480px;object-fit:contain;background:#0000000d}
.card audio{display:block;width:calc(100% - 24px);margin:14px 12px 4px}
figcaption{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 12px}
figcaption span{flex:1 1 110px;color:var(--soft)}
.failed figcaption span{color:var(--ink)}
.act{font:600 14px/1 inherit;font-family:inherit;color:var(--ink);background:transparent;border:1px solid var(--edge);border-radius:6px;padding:9px 12px;cursor:pointer}
.act:hover{border-color:var(--ink)}
.act:focus-visible{outline:2px solid var(--a);outline-offset:2px}
.wait{display:flex;justify-content:center;align-items:center;gap:8px;height:150px}
.wait i{width:12px;height:12px;background:var(--a);animation:step 1.2s steps(2) infinite}
.wait i:nth-child(2){background:var(--b);animation-delay:.2s}
.wait i:nth-child(3){background:var(--c);animation-delay:.4s}
@keyframes step{50%{transform:translateY(-10px)}}
@media (prefers-reduced-motion:reduce){.wait i{animation:none}}
.left{grid-column:1/-1;margin:0;color:var(--soft);font-size:13px}
`;
