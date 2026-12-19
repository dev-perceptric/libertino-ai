'use client';
import { useState, type FormEvent } from 'react';
import { BookmarkPlus, Check, GraduationCap, Undo2, WandSparkles, X } from 'lucide-react';
import { MAX_EDIT_REQUEST_CHARS, type Specialty } from '@libertino/contracts';
import { addPreferences, usePreferences } from '@/lib/notePreferences';
import { noteAsMarkdown, noteAsText, parseNote } from '@/lib/noteSections';
import { editNote, learnFromEdits } from '@/lib/scribeApi';
import type { NoteSection } from '@/lib/visitVault';
import { Badge, IconButton } from './ui';

type EditProps = {
  sections: NoteSection[];
  specialty: Specialty;
  // Called with each new version as it streams in, then once more when it's done.
  onDraft: (text: string) => void;
  onDone: (sections: NoteSection[]) => void;
  onFail: () => void;
  onBusy: (busy: boolean) => void;
};

// "Edit with AI": the clinician asks for a change in plain words. The note comes back whole, with the change made,
// and can be undone.
export function EditWithAi({ sections, specialty, onDraft, onDone, onFail, onBusy }: EditProps) {
  const [request, setRequest] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [previous, setPrevious] = useState<NoteSection[] | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const asked = request.trim();
    if (!asked || busy) return;
    setError('');
    setBusy(true);
    onBusy(true);
    const before = sections;
    let text = '';
    try {
      await editNote({ note: noteAsMarkdown(sections), sections: sections.map((section) => section.title), request: asked, specialty }, (piece) => {
        text += piece;
        onDraft(text);
      });
      const edited = parseNote(text);
      if (!edited.length) throw new Error('empty');
      setPrevious(before);
      onDone(edited);
      if (remember) addPreferences([asked]);
      setRequest('');
      setRemember(false);
    } catch {
      setError("The change didn't go through. Your note is unchanged. Try again.");
      onFail();
    } finally {
      setBusy(false);
      onBusy(false);
    }
  };

  const undo = () => {
    if (!previous) return;
    onDone(previous);
    setPrevious(null);
  };

  return (
    <form className="sc-ai-edit" onSubmit={submit} aria-label="Edit with AI">
      <div className="sc-ai-row">
        <WandSparkles aria-hidden="true" />
        <label className="sr-only" htmlFor="ai-edit">
          Change to make
        </label>
        <input
          id="ai-edit"
          className="sc-input"
          type="text"
          maxLength={MAX_EDIT_REQUEST_CHARS}
          placeholder="Ask for a change: shorten the HPI, make the plan a numbered list"
          value={request}
          onChange={(event) => setRequest(event.target.value)}
          disabled={busy}
        />
        <button className="sc-btn act" type="submit" disabled={busy || !request.trim()}>
          {busy ? 'Editing' : 'Edit note'}
        </button>
        {previous && !busy ? <IconButton label="Undo the last edit" icon={Undo2} onClick={undo} /> : null}
      </div>
      <label className="sc-check small">
        <input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} disabled={busy} />
        <span>Do this for every note</span>
      </label>
      {error ? (
        <p className="sc-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  );
}

type LearnProps = { before: NoteSection[]; after: NoteSection[]; specialty: Specialty };

// "Learn from my edits": compares the note as written with the clinician's edits and offers a few preferences to
// keep for the next notes.
export function LearnFromEdits({ before, after, specialty }: LearnProps) {
  const saved = usePreferences();
  const [state, setState] = useState<'idle' | 'loading' | 'done' | 'failed'>('idle');
  const [found, setFound] = useState<string[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);

  const learn = async () => {
    setState('loading');
    try {
      setFound(await learnFromEdits({ before: noteAsText(before), after: noteAsText(after), specialty }));
      setDismissed([]);
      setState('done');
    } catch {
      setState('failed');
    }
  };

  const isSaved = (item: string) => saved.some((have) => have.toLowerCase() === item.toLowerCase());
  const open = found.filter((item) => !dismissed.includes(item));

  return (
    <section className="sc-learn" aria-label="Learn from my edits" aria-busy={state === 'loading'}>
      <div className="sc-learn-head">
        <GraduationCap aria-hidden="true" />
        <span className="grow">You edited this note. Libertino can write the next ones closer to your style.</span>
        <button className="sc-btn" type="button" onClick={() => void learn()} disabled={state === 'loading'}>
          {state === 'loading' ? 'Reading your edits' : 'Learn from my edits'}
        </button>
      </div>
      {state === 'failed' ? (
        <p className="sc-error" role="alert">
          Couldn&apos;t read your edits. Try again.
        </p>
      ) : null}
      {state === 'done' && !found.length ? <p className="sc-fine">These edits fix this visit only. Nothing to keep for later notes.</p> : null}
      {open.length ? (
        <ul className="sc-learn-list">
          {open.map((item) => (
            <li key={item}>
              <span className="grow">{item}</span>
              {isSaved(item) ? (
                <Badge tone="green" icon={Check}>
                  Saved
                </Badge>
              ) : (
                <>
                  <IconButton label={`Keep: ${item}`} icon={BookmarkPlus} onClick={() => addPreferences([item])} />
                  <IconButton label={`Skip: ${item}`} icon={X} onClick={() => setDismissed((list) => [...list, item])} />
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
