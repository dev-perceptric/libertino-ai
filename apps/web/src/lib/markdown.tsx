import { Fragment, type ReactNode } from 'react';
import { hold } from '../../homepage/lines.mjs';

// A small renderer for our own legal pages: headings, paragraphs, lists, **bold** and [links](url).
// HTML comments are dropped. It never renders raw HTML.

const inline = (text: string): ReactNode[] => {
  const out: ReactNode[] = [];
  const pattern = /\*\*(.+?)\*\*|\[(.+?)\]\((.+?)\)/g;
  let last = 0;
  for (const m of text.matchAll(pattern)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1]) out.push(<strong key={m.index}>{m[1]}</strong>);
    else out.push(<a key={m.index} href={m[3]}>{m[2]}</a>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
};

type Block = { kind: 'h1' | 'h2' | 'h3' | 'p'; text: string } | { kind: 'ul' | 'ol'; items: string[] };

const parse = (source: string): Block[] => {
  const blocks: Block[] = [];
  const lines = source.replace(/<!--[\s\S]*?-->/g, '').split('\n');
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: 'p', text: para.join(' ') });
    para = [];
  };
  for (const raw of lines) {
    const line = raw.trim();
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const bullet = /^-\s+(.*)$/.exec(line);
    const numbered = /^\d+\.\s+(.*)$/.exec(line);
    if (!line) flush();
    else if (heading) {
      flush();
      blocks.push({ kind: `h${heading[1].length}` as 'h1' | 'h2' | 'h3', text: heading[2] });
    } else if (bullet || numbered) {
      flush();
      const kind = bullet ? 'ul' : 'ol';
      const item = (bullet ?? numbered)![1];
      const prev = blocks.at(-1);
      if (prev && prev.kind === kind) prev.items.push(item);
      else blocks.push({ kind, items: [item] });
    } else para.push(line);
  }
  flush();
  return blocks;
};

export function Markdown({ source }: { source: string }) {
  return (
    <>
      {parse(source).map((b, i) => {
        if ('items' in b) {
          const List = b.kind;
          return <List key={i}>{b.items.map((item, j) => <li key={j}>{inline(hold(item, { all: false }))}</li>)}</List>;
        }
        const { kind: Tag, text } = b;
        return <Fragment key={i}><Tag>{inline(hold(text, { all: Tag !== 'p' }))}</Tag></Fragment>;
      })}
    </>
  );
}
