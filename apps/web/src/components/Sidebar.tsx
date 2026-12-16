'use client';
import { Lock, PanelLeft, Search, SquarePen } from 'lucide-react';
import { useMemo, useState } from 'react';
import { groupChats } from '@/lib/chatGroups';
import type { ChatSummary } from '@/lib/vault';
import { AccountMenu, type AccountActions } from './AccountMenu';
import { ChatRow } from './ChatRow';

type Props = {
  chats: ChatSummary[];
  now: number;
  activeId: string | null;
  onNew: () => void;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onHide: () => void;
  account: AccountActions;
};

export function Sidebar({ chats, now, activeId, onNew, onOpen, onRename, onDelete, onHide, account }: Props) {
  const [query, setQuery] = useState('');
  const groups = useMemo(() => groupChats(chats, now, query), [chats, now, query]);
  const busy = account.busy;
  return (
    <aside className="sidebar" aria-label="Sidebar">
      <div className="side-head">
        <span className="lb-wordmark">Libertino</span>
        <button type="button" className="icon-btn" aria-label="Hide sidebar" onClick={onHide}>
          <PanelLeft size={20} aria-hidden />
        </button>
      </div>
      <button type="button" className="side-row" onClick={onNew} disabled={busy}>
        <SquarePen size={20} aria-hidden />
        New chat
      </button>
      <label className="side-row side-search">
        <Search size={20} aria-hidden />
        <span className="sr-only">Search chats</span>
        <input type="search" placeholder="Search chats" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <nav className="chat-groups" aria-label="Chats">
        {groups.map((g) => (
          <section key={g.label} aria-label={g.label}>
            <p className="chat-group-label">{g.label}</p>
            {g.items.map((c) => (
              <ChatRow key={c.id} chat={c} active={c.id === activeId} busy={busy} onOpen={onOpen} onRename={onRename} onDelete={onDelete} />
            ))}
          </section>
        ))}
        {groups.length === 0 && query ? <p className="chat-groups-empty">No chats match “{query}”.</p> : null}
      </nav>
      <p className="side-note">
        <Lock size={15} strokeWidth={2} aria-hidden />
        Chats are saved only on this device, encrypted.
      </p>
      <AccountMenu {...account} />
    </aside>
  );
}
