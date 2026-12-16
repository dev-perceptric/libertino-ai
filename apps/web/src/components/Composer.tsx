'use client';
import type { ModelTier } from '@libertino/contracts';
import { ArrowUp, ChevronDown, Square } from 'lucide-react';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { usePopover } from '@/hooks/usePopover';

const MAX_CHARS = 32_000;

const MODELS: { tier: ModelTier; name: string; hint: string; pro: boolean }[] = [
  { tier: 'fast', name: 'Fast', hint: 'Quick, sharp answers', pro: false },
  { tier: 'smart', name: 'Smart', hint: 'Deeper thinking, longer replies', pro: true },
];

type Props = {
  ready: boolean;
  busy: boolean;
  draft: string;
  onDraft: (text: string) => void;
  onSend: (text: string) => void;
  onStop: () => void;
  model: ModelTier;
  onModel: (model: ModelTier) => void;
};

function ModelPicker({ model, onModel }: Pick<Props, 'model' | 'onModel'>) {
  const { open: menuOpen, setOpen: setMenuOpen, toggle: toggleMenu, ref: menuRef } = usePopover<HTMLDivElement>();
  const current = MODELS.find((m) => m.tier === model) ?? MODELS[0];
  return (
    <div ref={menuRef} style={{ position: 'relative' }}>
      {menuOpen ? (
        <div className="menu model-menu" role="menu" aria-label="Model">
          {MODELS.map((m) => (
            <button
              key={m.tier}
              type="button"
              role="menuitemradio"
              aria-checked={m.tier === model}
              className="menu-item model-option"
              onClick={() => {
                onModel(m.tier);
                setMenuOpen(false);
              }}
            >
              <span className="model-option-name">
                {m.name}
                {m.pro ? <span className="pro-badge">Pro</span> : null}
              </span>
              <span className="model-option-hint">{m.hint}</span>
            </button>
          ))}
        </div>
      ) : null}
      <button type="button" className="model-pill" aria-haspopup="menu" aria-expanded={menuOpen} aria-label={`Model: ${current.name}`} onClick={toggleMenu}>
        {current.name}
        <ChevronDown size={16} aria-hidden />
      </button>
    </div>
  );
}

export function Composer({ ready, busy, draft, onDraft, onSend, onStop, model, onModel }: Props) {
  const [composing, setComposing] = useState(false);
  const canSend = ready && !busy && draft.trim().length > 0;
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (canSend) onSend(draft.trim());
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !composing) submit(e);
  };
  return (
    <form className="composer" onSubmit={submit}>
      <textarea
        aria-label="Message"
        placeholder="Ask anything privately…"
        rows={2}
        value={draft}
        maxLength={MAX_CHARS}
        disabled={!ready}
        onChange={(e) => onDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />
      <div className="composer-bar">
        <ModelPicker model={model} onModel={onModel} />
        {/* Separate keys: reusing one DOM button would turn Stop into a submit mid-click and resend. */}
        {busy ? (
          <button key="stop" type="button" className="send-btn" aria-label="Stop" onClick={onStop}>
            <Square size={16} fill="currentColor" aria-hidden />
          </button>
        ) : (
          <button key="send" type="submit" className="send-btn" aria-label="Send" disabled={!canSend}>
            <ArrowUp size={20} strokeWidth={2.2} aria-hidden />
          </button>
        )}
      </div>
    </form>
  );
}
