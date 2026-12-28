import type { ReactNode } from 'react';

type Props = { name: string; value: ReactNode; note?: ReactNode; part?: number };

// One number with its name. `part` draws how much of it is used, from 0 to 1.
export function Stat({ name, value, note, part }: Props) {
  return (
    <div className="stat">
      <dt>{name}</dt>
      <dd>{value}</dd>
      {part === undefined ? null : <span className="stat-bar" aria-hidden="true"><i style={{ width: `${Math.min(1, part) * 100}%` }} /></span>}
      {note ? <dd className="stat-note">{note}</dd> : null}
    </div>
  );
}
