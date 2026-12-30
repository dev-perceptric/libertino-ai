// Builds the homepage: its HTML, and one script with the figure engine, the figures, the scenes and the page code. Also builds the blog's styles and the page around its posts. Run: node homepage/build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { render, renderBlogCss, renderShell } from './page.mjs';
import { shapesOf } from './pixels.mjs';

const here = (name) => fileURLToPath(new URL(name, import.meta.url));
const read = (name) => readFileSync(here(name), 'utf8').trim();
const FIGURES = ['shift'];

const script = () =>
  [
    '// Built by homepage/build.mjs. Change the files in homepage/, not this one.',
    `/*! The figures are drawn with Hairline.\n${read('HAIRLINE-LICENSE')}\n*/`,
    '(() => {',
    read('kernel.js'),
    'const FIGURES = [];',
    'const hairline = (figure) => FIGURES.push(figure);',
    read('figures/shared.js'),
    ...FIGURES.map((name) => `(() => {\n${read(`figures/${name}.js`)}\n})();`),
    read('fireworks.js'),
    read('squares.js'),
    `const SPRITES = ${JSON.stringify(Object.fromEntries(['rooster', 'torch'].map((name) => [name, shapesOf(name)])))};`,
    read('scenes.js'),
    read('page.js'),
    '})();',
    '',
  ].join('\n');

export const OUTPUTS = [
  { file: here('../public/home.js'), build: script },
  { file: here('../content/home.html'), build: render },
  { file: here('../public/blog.css'), build: renderBlogCss },
  { file: here('../content/blog.html'), build: renderShell },
];

if (process.argv[1] === fileURLToPath(import.meta.url)) for (const { file, build } of OUTPUTS) writeFileSync(file, build());
