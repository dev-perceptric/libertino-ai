'use client';
import { useState } from 'react';
import { History, Sparkles } from 'lucide-react';
import type { Specialty } from '@libertino/contracts';
import { priorNotes } from '@/lib/patientHistory';
import { writePrevisit } from '@/lib/scribeApi';
import type { VisitSummary, VisitVault } from '@/lib/visitVault';

type Props = {
  earlier: VisitSummary[];
  specialty: Specialty;
  reason: string;
  summary: string;
  openVault: () => Promise<VisitVault>;
  onSummary: (summary: string) => void;
};

const shortDate = (at: number) => new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });

// Pre-charting for a returning patient: a short summary of their last few notes, ready before the visit starts.
// It goes along with the note as background.
export function PrevisitPanel({ earlier, specialty, reason, summary, openVault, onSummary }: Props) {
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');

  const prepare = async () => {
    setState('loading');
    let text = '';
    try {
      const notes = await priorNotes(await openVault(), earlier);
      await writePrevisit({ notes, specialty, reason }, (piece) => {
        text += piece;
        onSummary(text);
      });
      setState('idle');
    } catch {
      setState('failed');
    }
  };

  return (
    <section className="sc-previsit" aria-labelledby="previsit-title" aria-busy={state === 'loading'}>
      <div className="sc-previsit-head">
        <History aria-hidden="true" />
        <h3 id="previsit-title" className="grow">
          {earlier.length} earlier visit{earlier.length === 1 ? '' : 's'}, last on {shortDate(earlier[0].createdAt)}
        </h3>
        <button className="sc-btn" type="button" onClick={() => void prepare()} disabled={state === 'loading'}>
          <Sparkles aria-hidden="true" />
          {summary ? 'Prepare again' : 'Prepare a pre-visit summary'}
        </button>
      </div>
      {state === 'failed' ? (
        <p className="sc-error" role="alert">
          Couldn&apos;t prepare the summary. Try again.
        </p>
      ) : null}
      {summary ? (
        <div className="sc-field">
          <label htmlFor="previsit">Before the visit</label>
          <textarea id="previsit" rows={8} value={summary} onChange={(event) => onSummary(event.target.value)} disabled={state === 'loading'} />
        </div>
      ) : null}
    </section>
  );
}
