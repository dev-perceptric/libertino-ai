'use client';
import { useState, type FormEvent } from 'react';
import type { IcdCode } from '@libertino/contracts';
import { Check, Copy, FileText, Hash, Lightbulb, Plus, Search as SearchIcon, Sparkles, X } from 'lucide-react';
import { searchCodes } from '@/lib/scribeApi';
import { Empty, IconButton, Th } from './ui';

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
      <h2 id="codes-title" className="sr-only">
        ICD-10 codes
      </h2>
      <div className="sc-toolbar">
        <form className="sc-search" onSubmit={search} role="search">
          <SearchIcon aria-hidden="true" />
          <label className="sr-only" htmlFor="code-search">
            Find a code
          </label>
          <input id="code-search" className="sc-input" type="search" placeholder="Add a code: J02.9 or strep throat" value={query} onChange={(event) => setQuery(event.target.value)} />
          <button className="sr-only" type="submit" disabled={searching}>
            Search
          </button>
        </form>
        <span className="grow" />
        {status === 'loading' ? <span className="sc-count">Finding codes that fit this note</span> : null}
        <IconButton label="Suggest codes again" icon={Sparkles} onClick={onSuggest} disabled={status === 'loading'} />
        {codes.length ? <IconButton label={copied ? 'Copied' : 'Copy codes'} icon={copied ? Check : Copy} tone={copied ? 'done' : undefined} onClick={onCopy} /> : null}
      </div>
      {results?.length === 0 ? <p className="sc-fine">No billable codes match that.</p> : null}
      {results?.length ? (
        <div className="sc-results" role="list" aria-label="Matching codes">
          {results.map((code) => (
            <div role="listitem" key={code.code}>
              <button type="button" aria-label={`${code.code} ${code.description}`} onClick={() => add(code)}>
                <span className="sc-code">{code.code}</span> {code.description}
                <Plus aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
      {status === 'failed' ? (
        <p className="sc-error" role="alert">
          Couldn&apos;t suggest codes.{' '}
          <button className="sc-link" type="button" onClick={onSuggest}>
            Try again
          </button>
        </p>
      ) : null}
      {codes.length ? (
        <div className="sc-table-wrap">
          <table className="sc-table sc-code-list">
            <thead>
              <tr>
                <Th icon={Hash}>Code</Th>
                <Th icon={FileText}>Description</Th>
                <Th icon={Lightbulb}>Why it fits</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {codes.map((code) => (
                <tr key={code.code}>
                  <td>
                    <span className="sc-code">{code.code}</span>
                  </td>
                  <td>{code.description}</td>
                  <td className="muted">{code.why ?? 'Added by you'}</td>
                  <td className="act">
                    <IconButton label={`Remove ${code.code}`} icon={X} tone="danger" onClick={() => onChange(codes.filter((item) => item.code !== code.code))} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {status === 'idle' && codes.length === 0 ? (
        <Empty
          icon={Hash}
          title="No codes yet"
          line="Suggest codes from the note, or search for one above."
          compact
          action={
            <button className="sc-btn" type="button" onClick={onSuggest}>
              <Sparkles aria-hidden="true" /> Suggest codes from the note
            </button>
          }
        />
      ) : null}
      <p className="sc-fine">Suggestions only, checked against the 2026 CMS code list. Confirm each code before you bill.</p>
    </section>
  );
}
