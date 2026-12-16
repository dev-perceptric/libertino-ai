'use client';
import { useState, type FormEvent, type KeyboardEvent } from 'react';

type Props = { disabled: boolean; onSend: (text: string) => void; draft: string; onDraft: (text: string) => void };

export function Composer({ disabled, onSend, draft, onDraft }: Props) {
  const [composing, setComposing] = useState(false);
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || disabled) return;
    onSend(text);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !composing) submit(e);
  };
  return (
    <form className="composer" onSubmit={submit}>
      <textarea
        aria-label="Message"
        placeholder="Ask anything"
        rows={1}
        value={draft}
        maxLength={32000}
        onChange={(e) => onDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />
      <button className="btn btn-dark" type="submit" disabled={disabled || !draft.trim()}>Send</button>
    </form>
  );
}
