'use client';
import { Gauge, Sparkles } from 'lucide-react';
import type { EmLevel } from '@libertino/contracts';
import { Badge, IconButton } from './ui';

export type EmPatient = 'new' | 'established';
export type EmStatus = 'idle' | 'loading' | 'failed';

type Props = {
  em: EmLevel | null | undefined;
  patient: EmPatient;
  status: EmStatus;
  onPatient: (patient: EmPatient) => void;
  onSuggest: () => void;
};

// The office visit level (E/M code), suggested from the note's medical decision making, for a new or an
// established patient.
export function VisitLevel({ em, patient, status, onPatient, onSuggest }: Props) {
  return (
    <section className="sc-card sc-em" aria-labelledby="em-title" aria-busy={status === 'loading'}>
      <div className="sc-card-head">
        <h3 id="em-title">
          <Gauge aria-hidden="true" /> Visit level
        </h3>
        <span className="grow" />
        <div className="sc-seg" role="radiogroup" aria-label="Patient">
          {(['new', 'established'] as const).map((kind) => (
            <button key={kind} type="button" role="radio" aria-checked={patient === kind} className={patient === kind ? 'on' : ''} onClick={() => onPatient(kind)}>
              {kind === 'new' ? 'New patient' : 'Established'}
            </button>
          ))}
        </div>
        <IconButton label="Suggest the visit level" icon={Sparkles} onClick={onSuggest} disabled={status === 'loading'} />
      </div>
      {status === 'loading' ? <p className="sc-count">Reading the decision making in this note</p> : null}
      {status === 'failed' ? (
        <p className="sc-error" role="alert">
          Couldn&apos;t suggest a level.{' '}
          <button className="sc-link" type="button" onClick={onSuggest}>
            Try again
          </button>
        </p>
      ) : null}
      {status !== 'loading' && em ? (
        <div className="sc-em-row">
          <span className="sc-code">{em.code}</span>
          <span className="grow">
            <b>{em.description}</b>
            {em.why ? <span className="sc-em-why">{em.why}</span> : null}
          </span>
        </div>
      ) : null}
      {status === 'idle' && em === null ? <p className="sc-fine">The note doesn&apos;t say enough to pick a level. Add the decision making, then try again.</p> : null}
      {status === 'idle' && em === undefined ? (
        <p className="sc-fine">
          <Badge>Not suggested yet</Badge>
        </p>
      ) : null}
    </section>
  );
}

// "99213 Established patient, low complexity", the line it adds to copied codes.
export const emAsText = (em: EmLevel | null | undefined) => (em ? `${em.code} ${em.description}` : '');
