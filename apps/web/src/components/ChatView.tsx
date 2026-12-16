'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { ChatMessage, ErrorCode, ModelTier, SseEvent } from '@libertino/contracts';
import { streamChat } from '@/lib/chatClient';
import { getSupabase } from '@/lib/supabase';
import { openVault, type ChatSummary, type Vault } from '@/lib/vault';
import { AgeGate } from './AgeGate';
import { Composer } from './Composer';
import { MessageList, type UiMessage } from './MessageList';
import { QuotaBanner, type QuotaState } from './QuotaBanner';

const ERROR_COPY: Partial<Record<ErrorCode, string>> = {
  plan_required: 'Smart is part of Pro. Switch to Fast to keep chatting.',
  safety_unavailable: "Libertino's safety check is down for a moment. Your message wasn't counted. Try again in a minute.",
  provider_failed: "The AI didn't answer. Your message wasn't counted. Try again.",
  invalid_request: "That message couldn't be sent. Try shortening it.",
};

const titleFor = (text: string) => (text.length > 48 ? `${text.slice(0, 47)}…` : text);
const toStored = (messages: UiMessage[]): ChatMessage[] =>
  messages.filter((m) => m.status !== 'removed' && m.content).map(({ role, content }) => ({ role, content }));
const fromStored = (messages: ChatMessage[]): UiMessage[] =>
  messages.map((m) => ({ id: crypto.randomUUID(), role: m.role, content: m.content, status: 'done' }));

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
  const threadEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const supabase = getSupabase();
    supabase.auth.getSession().then(({ data }) => {
      if (!data.session) router.replace('/login');
      else setToken(data.session.access_token);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => setToken(session?.access_token ?? null));
    openVault().then(async (v) => {
      setVault(v);
      setChats(await v.listChats());
    });
    return () => sub.subscription.unsubscribe();
  }, [router]);

  useEffect(() => {
    threadEnd.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  const newChat = () => {
    controller.current?.abort();
    setChatId(null);
    setMessages([]);
    setError(null);
  };

  const openChat = async (id: string) => {
    if (!vault || busy) return;
    const chat = await vault.getChat(id);
    if (!chat) return;
    setChatId(chat.id);
    setCreatedAt(chat.createdAt);
    setMessages(fromStored(chat.messages));
    setError(null);
  };

  const wipeAll = async () => {
    if (!vault || !window.confirm('Delete every chat on this device? This cannot be undone.')) return;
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
    setBusy(true);
    setError(null);
    setDraft('');
    const id = chatId ?? crypto.randomUUID();
    const started = chatId ? createdAt : Date.now();
    const user: UiMessage = { id: crypto.randomUUID(), role: 'user', content: text, status: 'done' };
    const reply: UiMessage = { id: crypto.randomUUID(), role: 'assistant', content: '', status: 'streaming' };
    const before = messages;
    const show = () => setMessages([...before, user, { ...reply }]);
    show();

    let finished = false;
    let failure: { code: ErrorCode; resetAt?: string } | null = null;
    const onEvent = (e: SseEvent) => {
      if (e.type === 'delta' && reply.status === 'streaming') reply.content += e.text;
      else if (e.type === 'crisis') reply.crisis = e.lines;
      else if (e.type === 'abort') Object.assign(reply, { content: '', status: 'removed', abortReason: e.reason });
      else if (e.type === 'error') {
        failure = { code: e.code, resetAt: e.resetAt };
        if (e.code === 'provider_failed' && reply.content) reply.status = 'cut_off';
      } else if (e.type === 'done') {
        finished = true;
        if (reply.status === 'streaming') reply.status = 'done';
        setQuota({ remainingToday: e.remainingToday });
      }
      show();
    };

    controller.current = new AbortController();
    try {
      await streamChat({ messages: [...toStored(before), { role: 'user', content: text }], model }, token, onEvent, controller.current.signal);
    } catch {
      if (!controller.current.signal.aborted) failure = failure ?? { code: 'provider_failed' };
    }

    const keptPartial = reply.status === 'cut_off';
    if (finished || keptPartial) {
      if (reply.status === 'streaming') reply.status = reply.content ? 'cut_off' : 'done';
      const final = [...before, user, { ...reply }];
      setMessages(final);
      await vault.saveChat({ id, title: titleFor(toStored(final)[0]?.content ?? text), createdAt: started, updatedAt: Date.now(), messages: toStored(final) });
      setChatId(id);
      setCreatedAt(started);
      setChats(await vault.listChats());
    } else {
      // Nothing usable came back: put the message back in the box so it can be retried.
      setMessages(before);
      setDraft(text);
    }

    const f = failure as { code: ErrorCode; resetAt?: string } | null;
    if (f && (f.code === 'quota_exceeded' || f.code === 'rate_limited') && f.resetAt) {
      setQuota((q) => ({ ...q, limited: { code: f.code as 'quota_exceeded' | 'rate_limited', resetAt: f.resetAt! } }));
    } else if (f && !(f.code === 'provider_failed' && keptPartial)) {
      setError(ERROR_COPY[f.code] ?? ERROR_COPY.provider_failed!);
    }
    setBusy(false);
  };

  return (
    <div className="app">
      <AgeGate />
      <aside className="sidebar">
        <Link href="/" className="lb-wordmark">Libertino</Link>
        <button className="btn" onClick={newChat}>New chat</button>
        <nav aria-label="Chats">
          {chats.map((c) => (
            <button key={c.id} className="chat-link" aria-current={c.id === chatId} onClick={() => openChat(c.id)}>
              {c.title}
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <p style={{ margin: 0 }}>Chats are saved only on this device, encrypted.</p>
          <button className="link-btn" onClick={wipeAll}>Delete all chats on this device</button>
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
