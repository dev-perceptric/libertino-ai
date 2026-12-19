'use client';
import { useRef, useState } from 'react';
import {
  DOCUMENT_KINDS,
  HANDOUT_LANGUAGES,
  MAX_DOCUMENT_INSTRUCTIONS,
  MAX_RECIPIENT_CHARS,
  type DocumentKind,
  type HandoutLanguage,
  type Specialty,
} from '@libertino/contracts';
import { ScribeApiError, writeDocument } from '@/lib/scribeApi';
import type { SavedDocument } from '@/lib/visitVault';
import { Check, Copy, FilePlus2, Files, Mail, Printer, Sparkles, Trash2 } from 'lucide-react';
import { CardHead, Empty, IconButton } from './ui';

const COPIED_MS = 1800;
// Letters that go to a named person or office.
const ADDRESSED: readonly DocumentKind[] = ['referral', 'necessity', 'custom'];

const ERRORS: Partial<Record<ScribeApiError['code'], string>> = {
  rate_limited: 'Too many requests at once. Wait a minute, then try again.',
  unauthorized: 'Your session ended. Log in again to keep going.',
  network: 'The connection dropped. Check your internet, then try again.',
};
const errorText = (error: unknown) => (error instanceof ScribeApiError && ERRORS[error.code]) || "The letter writer didn't answer. Try again in a moment.";

const kindName = (kind: DocumentKind) => DOCUMENT_KINDS.find((item) => item.id === kind)?.name ?? 'Letter';

type Props = {
  note: string;
  specialty: Specialty;
  documents: SavedDocument[];
  onChange: (documents: SavedDocument[]) => void;
};

// Letters written from the finished note: pick a kind, add anything it needs, then edit, copy or print it.
export function DocumentsPanel({ note, specialty, documents, onChange }: Props) {
  const [kind, setKind] = useState<DocumentKind>('work_note');
  const [recipient, setRecipient] = useState('');
  const [instructions, setInstructions] = useState('');
  const [language, setLanguage] = useState<HandoutLanguage>('English');
  const [open, setOpen] = useState<SavedDocument | null>(null);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const stopRef = useRef<AbortController | null>(null);

  const write = async () => {
    setError('');
    if (kind === 'custom' && !instructions.trim()) {
      setError('Describe the letter you need in "Anything to add".');
      return;
    }
    const draft: SavedDocument = { id: crypto.randomUUID(), kind, title: kindName(kind), body: '', createdAt: Date.now() };
    setOpen(draft);
    setWriting(true);
    stopRef.current = new AbortController();
    let body = '';
    try {
      await writeDocument(
        {
          kind,
          note,
          specialty,
          ...(ADDRESSED.includes(kind) && recipient.trim() ? { recipient: recipient.trim() } : {}),
          ...(instructions.trim() ? { instructions: instructions.trim() } : {}),
          ...(kind === 'instructions' ? { language } : {}),
        },
        (piece) => {
          body += piece;
          setOpen({ ...draft, body });
        },
        stopRef.current.signal,
      );
      const finished = { ...draft, body: body.trim() };
      setOpen(finished);
      onChange([finished, ...documents]);
    } catch (caught) {
      setError(errorText(caught));
      setOpen(null);
    } finally {
      setWriting(false);
    }
  };

  const edit = (body: string) => setOpen((current) => (current ? { ...current, body } : current));
  const keepEdit = () => {
    if (!open || writing) return;
    onChange(documents.map((item) => (item.id === open.id ? open : item)));
  };

  const copy = async () => {
    if (!open) return;
    await navigator.clipboard.writeText(open.body);
    setCopied(true);
    window.setTimeout(() => setCopied(false), COPIED_MS);
  };

  const remove = (id: string) => {
    if (!window.confirm('Delete this letter from the visit?')) return;
    onChange(documents.filter((item) => item.id !== id));
    if (open?.id === id) setOpen(null);
  };

  const hint = DOCUMENT_KINDS.find((item) => item.id === kind)?.hint;

  return (
    <section className="sc-letters" aria-labelledby="docs-title">
      <h2 id="docs-title" className="sr-only">
        Letters
      </h2>
      <div className="sc-form">
        <div className="sc-card sc-form">
          <CardHead icon={FilePlus2} title="New letter" />
          <div className="sc-field">
            <label htmlFor="doc-kind">Letter</label>
            <select id="doc-kind" value={kind} onChange={(event) => setKind(event.target.value as DocumentKind)} disabled={writing}>
              {DOCUMENT_KINDS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            {hint ? <p className="sc-hint">{hint}</p> : null}
          </div>
          {ADDRESSED.includes(kind) ? (
            <div className="sc-field">
              <label htmlFor="doc-to">To (optional)</label>
              <input
                id="doc-to"
                type="text"
                maxLength={MAX_RECIPIENT_CHARS}
                placeholder="Dr. Lee, Pediatric ENT"
                value={recipient}
                onChange={(event) => setRecipient(event.target.value)}
                disabled={writing}
              />
            </div>
          ) : null}
          {kind === 'instructions' ? (
            <div className="sc-field">
              <label htmlFor="doc-language">Language</label>
              <select id="doc-language" value={language} onChange={(event) => setLanguage(event.target.value as HandoutLanguage)} disabled={writing}>
                {HANDOUT_LANGUAGES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="sc-field">
            <label htmlFor="doc-instructions">Anything to add{kind === 'custom' ? '' : ' (optional)'}</label>
            <textarea
              id="doc-instructions"
              rows={3}
              maxLength={MAX_DOCUMENT_INSTRUCTIONS}
              placeholder={kind === 'custom' ? 'What the letter is for and who reads it.' : 'Off work through Friday. Light duty for 2 weeks after.'}
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
              disabled={writing}
            />
          </div>
          <button className="sc-btn act wide" type="button" onClick={write} disabled={writing}>
            <Sparkles aria-hidden="true" />
            {writing ? 'Writing' : `Write ${kindName(kind).toLowerCase()}`}
          </button>
        </div>
        {documents.length ? (
          <div className="sc-card">
            <CardHead icon={Files} title="Saved letters" />
            <ul className="sc-doc-list">
              {documents.map((item) => (
                <li key={item.id} className={open?.id === item.id ? 'on' : ''}>
                  <button type="button" className="sc-doc-pick" onClick={() => setOpen(item)} disabled={writing}>
                    <span className="sc-kind-icon" aria-hidden="true">
                      <Mail />
                    </span>
                    <span>
                      <b>{item.title}</b>
                      <small>{new Date(item.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</small>
                    </span>
                  </button>
                  <IconButton label={`Delete ${item.title}`} icon={Trash2} tone="danger" onClick={() => remove(item.id)} disabled={writing} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>

      <div className="sc-paper">
        {error ? (
          <p className="sc-error" role="alert">
            {error}
          </p>
        ) : null}
        {open ? (
          <div className="sc-paper" aria-busy={writing}>
            <div className="sc-card-head">
              <h3>
                <Mail aria-hidden="true" />
                <label htmlFor="doc-body">{open.title}</label>
              </h3>
              {writing ? null : (
                <>
                  <IconButton label={copied ? 'Copied' : 'Copy letter'} icon={copied ? Check : Copy} tone={copied ? 'done' : undefined} onClick={copy} />
                  <IconButton label="Print letter" icon={Printer} onClick={() => window.print()} />
                </>
              )}
            </div>
            <div className="sc-field">
              <textarea id="doc-body" value={open.body} onChange={(event) => edit(event.target.value)} onBlur={keepEdit} readOnly={writing} />
            </div>
            <p className="sc-fine">Fill in anything in [brackets] and check every line before it goes out. Edits save on this device.</p>
            {/* Only this prints: the page's print styles hide everything else. */}
            <div className="sc-print" aria-hidden="true">
              {open.body}
            </div>
          </div>
        ) : (
          <div className="sc-card">
            <Empty icon={Mail} title="No letter open" line="Pick a letter on the left and write it from this visit's note." compact />
          </div>
        )}
      </div>
    </section>
  );
}
