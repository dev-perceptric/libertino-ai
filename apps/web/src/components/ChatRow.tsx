'use client';
import { useState } from 'react';
import { usePopover } from '@/hooks/usePopover';
import type { ChatSummary } from '@/lib/vault';
import { Pixel } from './Pixel';

type Props = {
  chat: ChatSummary;
  active: boolean;
  busy: boolean;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
};

export function ChatRow({ chat, active, busy, onOpen, onRename, onDelete }: Props) {
  const { open: menuOpen, setOpen: setMenuOpen, toggle: toggleMenu, ref: menuRef } = usePopover<HTMLDivElement>();
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState(chat.title);

  const finish = (save: boolean) => {
    setRenaming(false);
    const next = title.trim();
    if (save && next && next !== chat.title) onRename(chat.id, next);
  };

  if (renaming) {
    return (
      <div className="chat-row" data-active={active}>
        <input
          className="chat-row-rename"
          aria-label="Chat name"
          value={title}
          autoFocus
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => finish(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') finish(true);
            if (e.key === 'Escape') finish(false);
          }}
        />
      </div>
    );
  }

  return (
    <div className="chat-row" data-active={active} ref={menuRef}>
      {active ? <Pixel name="next" className="chat-row-here" /> : null}
      <button type="button" className="chat-row-open" aria-current={active} disabled={busy} onClick={() => onOpen(chat.id)}>
        {chat.title}
      </button>
      <button
        type="button"
        className="icon-btn"
        aria-label={`Options for ${chat.title}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        disabled={busy}
        onClick={toggleMenu}
      >
        <Pixel name="more" />
      </button>
      {menuOpen ? (
        <div className="menu row-menu" role="menu">
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={() => {
              setMenuOpen(false);
              setTitle(chat.title);
              setRenaming(true);
            }}
          >
            <Pixel name="pen" />
            Rename
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            data-tone="danger"
            onClick={() => {
              setMenuOpen(false);
              onDelete(chat.id);
            }}
          >
            <Pixel name="trash" />
            Delete
          </button>
        </div>
      ) : null}
    </div>
  );
}
