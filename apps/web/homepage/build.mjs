// Puts the figure engine, the figures and the page code into one file: node homepage/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const read = (name) => readFileSync(here(name), 'utf8').trim();
export const FIGURES = ['shelf', 'shred', 'letter', 'shift'];
export const OUT = here('../public/home.js');

export const bundle = () =>
  [
    '// Built by homepage/build.mjs. Change the files in homepage/, not this one.',
    `/*! The figures are drawn with Hairline.\n${read('HAIRLINE-LICENSE')}\n*/`,
    '(() => {',
    read('kernel.js'),
    'const FIGURES = [];',
    'const hairline = (figure) => FIGURES.push(figure);',
    read('figures/shared.js'),
    ...FIGURES.map((name) => `(() => {\n${read(`figures/${name}.js`)}\n})();`),
    read('flag.js'),
    read('page.js'),
    '})();',
    '',
  ].join('\n');

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(OUT, bundle());
