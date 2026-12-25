import type { HotlineLine } from '@libertino/contracts';

export function CrisisCard({ lines }: { lines: HotlineLine[] }) {
  return (
    <aside className="crisis" aria-label="Crisis support">
      <h2>You don&apos;t have to go through this alone.</h2>
      <p>Free, confidential help is available right now.</p>
      <ul>
        {lines.map((line) => (
          <li key={line.name}>
            {line.url ? <a href={line.url} target="_blank" rel="noreferrer">{line.name}</a> : <span>{line.name}</span>}
            {line.phone ? <> · <a href={`tel:${line.phone.replace(/\s+/g, '')}`}>{line.phone}</a></> : null}
          </li>
        ))}
      </ul>
    </aside>
  );
}
