'use client';
import { useState, type FormEvent } from 'react';
import type { IcdCode } from '@libertino/contracts';
import { searchCodes } from '@/lib/scribeApi';

export type CodesStatus = 'idle' | 'loading' | 'failed';

// Codes as they go into a chart or a claim: one per line, code then description.
export const codesAsText = (codes: readonly IcdCode[]) => codes.map((code) => `${code.code} ${code.description}`).join('\n');

type Props = {
  codes: IcdCode[];
  status: CodesStatus;
  copied: boolean;
  onSuggest: () => void;
  onChange: (codes: IcdCode[]) => void;
  onCopy: () => void;
};

// ICD-10-CM codes for the note: suggested from the note, then checked, trimmed or added to by the clinician.
export function CodesPanel({ codes, status, copied, onSuggest, onChange, onCopy }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<IcdCode[] | null>(null);
  const [searching, setSearching] = useState(false);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    try {
      setResults(await searchCodes(query));
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const add = (code: IcdCode) => {
    if (!codes.some((item) => item.code === code.code)) onChange([...codes, code]);
    setResults(null);
    setQuery('');
  };

  return (
    <section className="sc-codes" aria-labelledby="codes-title" aria-busy={status === 'loading'}>
      <div className="sc-note-bar">
        <h2 id="codes-title">ICD-10 codes</h2>
        {codes.length ? (
          <button className="sc-btn" type="button" onClick={onCopy}>
            {copied ? 'Copied' : 'Copy codes'}
          </button>
        ) : null}
      </div>
      {status === 'loading' ? <p className="sc-fine">Finding codes that fit this note…</p> : null}
      {status === 'failed' ? (
        <p className="sc-error" role="alert">
          Couldn&apos;t suggest codes.{' '}
          <button className="sc-link" type="button" onClick={onSuggest}>
            Try again
          </button>
        </p>
      ) : null}
      {status === 'idle' && codes.length === 0 ? (
        <p className="sc-fine">
          No codes yet.{' '}
          <button className="sc-link" type="button" onClick={onSuggest}>
            Suggest codes from the note
          </button>
        </p>
      ) : null}
      {codes.length ? (
        <ul className="sc-code-list">
          {codes.map((code) => (
            <li key={code.code}>
              <code>{code.code}</code>
              <div>
                <b>{code.description}</b>
                {code.why ? <span>{code.why}</span> : null}
              </div>
              <button className="sc-link" type="button" aria-label={`Remove ${code.code}`} onClick={() => onChange(codes.filter((item) => item.code !== code.code))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <form className="sc-code-search" onSubmit={search} role="search">
        <label className="sr-only" htmlFor="code-search">
          Find a code
        </label>
        <input id="code-search" type="search" placeholder="Add a code: search J02.9 or strep throat" value={query} onChange={(event) => setQuery(event.target.value)} />
        <button className="sc-btn" type="submit" disabled={searching}>
          {searching ? 'Searching…' : 'Search'}
        </button>
      </form>
      {results?.length === 0 ? <p className="sc-fine">No billable codes match that.</p> : null}
      {results?.length ? (
        <ul className="sc-code-results">
          {results.map((code) => (
            <li key={code.code}>
              <button type="button" onClick={() => add(code)}>
                <code>{code.code}</code> {code.description}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="sc-fine">Suggestions only, checked against the 2026 CMS code list. Confirm each code before you bill.</p>
    </section>
  );
}
