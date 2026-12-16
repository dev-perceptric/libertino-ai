'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { ModelTier, SseEvent } from '@libertino/contracts';
import { streamChat } from '@/lib/chatClient';
import { applyEvent, fromStored, requestMessages, settle, startTurn, toStored, type UiMessage } from '@/lib/chatSession';
import { getSupabase } from '@/lib/supabase';
import { openVault, type ChatSummary, type Vault } from '@/lib/vault';
import { AgeGate } from './AgeGate';
import { Composer } from './Composer';
import { MessageList } from './MessageList';
import { QuotaBanner, type QuotaState } from './QuotaBanner';

const titleFor = (text: string) => (text.length > 48 ? `${text.slice(0, 47)}…` : text);

export function ChatView() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [vault, setVault] = useState<Vault | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [createdAt, setCreatedAt] = useState(0);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [quota, setQuota] = useState<QuotaState>({});
  const [model, setModel] = useState<ModelTier>('fast');
  const controller = useRef<AbortController | null>(null);
  // Bumped whenever the visible chat changes, so a reply that finishes late can't land in the wrong chat.
  const generation = useRef(0);
  const threadEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const supabase = getSupabase();
    let account: string | null = null;
    let live = true;
    // Each account gets its own vault, so two people on one browser never see each other's chats.
    const switchAccount = (id: string | null) => {
      if (id === account) return;
      account = id;
      generation.current += 1;
      setVault(null);
      setChats([]);
      setChatId(null);
      setMessages([]);
      if (!id) return;
      openVault(`libertino:${id}`).then(async (v) => {
        if (!live || account !== id) return;
        setVault(v);
        const list = await v.listChats();
        if (live && account === id) setChats(list);
      });
    };
    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) return router.replace('/login');
      setToken(data.session.access_token);
      switchAccount(data.session.user.id);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setToken(session?.access_token ?? null);
      switchAccount(session?.user.id ?? null);
    });
    return () => {
      live = false;
      sub.subscription.unsubscribe();
    };
  }, [router]);

  useEffect(() => {
    threadEnd.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  const newChat = () => {
    if (busy) return;
    generation.current += 1;
    setChatId(null);
    setMessages([]);
    setError(null);
  };

  const openChat = async (id: string) => {
    if (!vault || busy) return;
    const gen = ++generation.current;
    const chat = await vault.getChat(id);
    if (!chat || gen !== generation.current) return;
    setChatId(chat.id);
    setCreatedAt(chat.createdAt);
    setMessages(fromStored(chat.messages));
    setError(null);
  };

  const wipeAll = async () => {
    if (!vault || busy || !window.confirm('Delete every chat on this device? This cannot be undone.')) return;
    await vault.wipe();
    setChats([]);
    newChat();
  };

  const signOut = async () => {
    await getSupabase().auth.signOut();
    router.replace('/login');
  };

  const send = async (text: string) => {
    if (!token || !vault || busy) return;
    const gen = generation.current;
    setBusy(true);
    setError(null);
    setDraft('');
    const id = chatId ?? crypto.randomUUID();
    const started = chatId ? createdAt : Date.now();
    const user: UiMessage = { id: crypto.randomUUID(), role: 'user', content: text, status: 'done' };
    const before = messages;
    let turn = startTurn();
    const onEvent = (e: SseEvent) => {
      turn = applyEvent(turn, e);
      if (gen === generation.current) setMessages([...before, user, turn.reply]);
    };
    setMessages([...before, user, turn.reply]);

    const abort = new AbortController();
    controller.current = abort;
    let dropped = false;
    try {
      await streamChat({ messages: requestMessages(toStored(before), text), model }, token, onEvent, abort.signal);
      dropped = !turn.finished && !turn.failure;
    } catch {
      dropped = true;
    }

    try {
      const out = settle(turn, { dropped, stopped: abort.signal.aborted });
      if (turn.remainingToday !== undefined) setQuota({ remainingToday: turn.remainingToday });
      if (out.limited) {
        const limited = out.limited;
        setQuota((q) => ({ ...q, limited }));
      }
      if (gen !== generation.current) return;
      const shown = out.show ? [...before, { ...user, local: !out.save }, out.reply] : before;
      setMessages(shown);
      if (out.restoreDraft) setDraft(text);
      if (out.notice) setError(out.notice);
      if (out.save) {
        const stored = toStored(shown);
        await vault.saveChat({ id, title: titleFor(stored[0]?.content ?? text), createdAt: started, updatedAt: Date.now(), messages: stored });
        setChatId(id);
        setCreatedAt(started);
        setChats(await vault.listChats());
      }
    } catch {
      setError("This chat couldn't be saved on this device.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app">
      <AgeGate />
      <aside className="sidebar">
        <Link href="/" className="lb-wordmark">Libertino</Link>
        <button className="btn" onClick={newChat} disabled={busy}>New chat</button>
        <nav aria-label="Chats">
          {chats.map((c) => (
            <button key={c.id} className="chat-link" aria-current={c.id === chatId} onClick={() => openChat(c.id)}>
              {c.title}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <p style={{ margin: 0 }}>Chats are saved only on this device, encrypted.</p>
          <button className="link-btn" onClick={wipeAll} disabled={busy}>Delete all chats on this device</button>
          <button className="link-btn" onClick={signOut}>Sign out</button>
          <div className="links">
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            <Link href="/rules">Rules</Link>
          </div>
        </div>
      </aside>
      <main className="main">
        <div className="topbar">
          <select aria-label="Model" value={model} onChange={(e) => setModel(e.target.value as ModelTier)}>
            <option value="fast">Fast</option>
            <option value="smart">Smart (Pro)</option>
          </select>
          <QuotaBanner quota={quota} />
        </div>
        <div className="thread">
          {messages.length === 0 ? (
            <div className="empty">
              <h1>Ask anything.</h1>
              <p>Your chats stay on this device.</p>
            </div>
          ) : (
            <MessageList messages={messages} />
          )}
          <div ref={threadEnd} />
        </div>
        <div className="composer-wrap">
          {error ? <p className="error" role="alert">{error}</p> : null}
          <Composer disabled={busy || !token || !vault} onSend={send} draft={draft} onDraft={setDraft} />
        </div>
      </main>
    </div>
  );
}
