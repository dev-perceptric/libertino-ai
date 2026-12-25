'use client';
import { MODELS, SEALED_MODELS, type ModelTier, type SealedModelId, type SseEvent } from '@libertino/contracts';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { planImport, readBackupFile, toBackupFile } from '@/lib/backup';
import { type Attachments, type StoredMessage, NO_ATTACHMENTS } from '@/lib/attachments';
import { streamChat, transcribe } from '@/lib/chatClient';
import {
  applyEvent,
  deleteExchange,
  editPoint,
  fromStored,
  requestMessages,
  retryPoint,
  discard,
  settle,
  startTurn,
  toStored,
  type Outcome,
  type PictureChoice,
  type UiMessage,
} from '@/lib/chatSession';
import { createPicture, settlePicture } from '@/lib/pictures';
import { streamSealedChat } from '@/lib/sealedChat';
import { useSealed } from '@/hooks/useSealed';
import { useBilling } from '@/hooks/useBilling';
import { useAccount } from '@/lib/account';
import { bringOldChats, wipeOldChats } from '@/lib/oldChats';
import { openVault, vaultName, type ChatSummary, type Vault } from '@/lib/vault';
import { AgeGate } from './AgeGate';
import { Composer } from './Composer';
import { Starters, Welcome } from './EmptyState';
import { MessageList } from './MessageList';
import { clearWantedPro, keepWantedPro, wantedPro } from '@/lib/wantedPro';
import { Pixel } from './Pixel';
import { ProDialog } from './ProDialog';
import { SealBadge } from './SealBadge';
import type { QuotaState } from './QuotaBanner';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

type Notice = { text: string; tone: 'error' | 'info' };

const TITLE_MAX = 48;
const NEAR_BOTTOM_PX = 120;
const DATE_CHARS = 10;
const SIDEBAR_KEY = 'libertino.sidebar';
const OLD_CHATS_STUCK = "Some of your older chats haven't come over to this address yet. They're safe, and refreshing the page tries again.";
const OLD_CHATS_LEFT = "The chats here are deleted, but we couldn't check libertino.chat for older ones. Please refresh and delete again if any appear.";
const SAVE_FAILED = "This chat couldn't be saved on this device.";
const ERROR_COPY_PICTURE = "The picture couldn't be made. Try again.";

const clipTitle = (text: string) => (text.length > TITLE_MAX ? `${text.slice(0, TITLE_MAX - 1)}…` : text);
const titleFor = (m: StoredMessage | undefined) =>
  clipTitle(m?.content || m?.files?.[0]?.name || (m?.images?.length ? 'Picture' : 'New chat'));
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const download = (name: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
};

type SignedIn = Extract<ReturnType<typeof useAccount>, { status: 'signed-in' }>;

export function ChatView() {
  const router = useRouter();
  const account = useAccount();
  useState(keepWantedPro);

  useEffect(() => {
    if (account.status === 'signed-out') router.replace('/login');
  }, [account.status, router]);

  if (account.status !== 'signed-in') return null;
  // Each account gets its own screen and its own vault, so two people on one browser never see each other's chats.
  return <ChatScreen key={account.userId} account={account} />;
}

function ChatScreen({ account }: { account: SignedIn }) {
  const [vault, setVault] = useState<Vault | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  // The time the chat list was last loaded, used for the Today / Yesterday labels.
  const [listedAt, setListedAt] = useState(Date.now);
  const [chatId, setChatId] = useState<string | null>(null);
  const [createdAt, setCreatedAt] = useState(0);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [attach, setAttach] = useState<Attachments>(NO_ATTACHMENTS);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [quota, setQuota] = useState<QuotaState>({});
  // Null until the gateway says whether chats are sealed; nothing can be sent before that.
  const sealed = useSealed();
  const [model, setModel] = useState<string | null>(null);
  const models = sealed?.enabled ? SEALED_MODELS : MODELS;
  const modelId = model ?? models[0].id;
  // Set while the message box makes pictures instead of chatting.
  const [picture, setPicture] = useState<PictureChoice | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(() => localStorage.getItem(SIDEBAR_KEY) !== 'closed');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [wanted] = useState(wantedPro);
  const [proOpen, setProOpen] = useState(wanted !== null);
  useEffect(clearWantedPro, []);
  const billing = useBilling(account.userId, account.getToken, (text) => setNotice({ text, tone: 'info' }));
  const isPro = billing?.plan === 'pro';
  const controller = useRef<AbortController | null>(null);
  // Bumped whenever the visible chat changes, so a reply that finishes late can't land in the wrong chat.
  const generation = useRef(0);
  // Chats saved before the chat had its own address are still arriving until this is done.
  const bringing = useRef<AbortController | null>(null);
  const thread = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const showList = (list: ChatSummary[]) => {
    setChats(list);
    setListedAt(Date.now());
  };

  const { userId } = account;
  useEffect(() => {
    let live = true;
    const moving = new AbortController();
    bringing.current = moving;
    void (async () => {
      const v = await openVault(vaultName(userId));
      if (!live) return;
      setVault(v);
      const list = await v.listChats();
      if (!live) return;
      setChats(list);
      setListedAt(Date.now());
      try {
        const moved = await bringOldChats(userId, v, moving.signal);
        if (!live || moved === 0) return;
        setNotice({ text: `Welcome to Libertino's new address. ${plural(moved, 'chat')} came along with you.`, tone: 'info' });
      } catch {
        if (!live || moving.signal.aborted) return;
        setNotice({ text: OLD_CHATS_STUCK, tone: 'info' });
      }
      setChats(await v.listChats());
      setListedAt(Date.now());
    })();
    return () => {
      live = false;
      moving.abort();
    };
  }, [userId]);

  useEffect(() => {
    const el = thread.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  const onThreadScroll = () => {
    const el = thread.current;
    if (el) stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
  };

  const refreshList = async (v: Vault) => showList(await v.listChats());

  const showSidebar = (open: boolean) => {
    setSidebarOpen(open);
    localStorage.setItem(SIDEBAR_KEY, open ? 'open' : 'closed');
  };

  const newChat = () => {
    if (busy) return;
    generation.current += 1;
    setChatId(null);
    setMessages([]);
    setNotice(null);
    setDrawerOpen(false);
  };

  const openChat = async (id: string) => {
    if (!vault || busy) return;
    const gen = ++generation.current;
    const chat = await vault.getChat(id);
    if (!chat || gen !== generation.current) return;
    stickToBottom.current = true;
    setChatId(chat.id);
    setCreatedAt(chat.createdAt);
    setMessages(fromStored(chat.messages));
    setNotice(null);
    setDrawerOpen(false);
  };

  // Puts the person's message and an empty reply on screen; returns what the rest of the turn needs.
  const begin = (text: string, base: UiMessage[], sent: Attachments, reply: UiMessage) => {
    setBusy(true);
    setNotice(null);
    setDraft('');
    stickToBottom.current = true;
    const user: UiMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: text,
      status: 'done',
      ...(sent.images.length ? { images: sent.images } : {}),
      ...(sent.files.length ? { files: sent.files } : {}),
    };
    setMessages([...base, user, reply]);
    const abort = new AbortController();
    controller.current = abort;
    return { gen: generation.current, id: chatId ?? crypto.randomUUID(), started: chatId ? createdAt : Date.now(), user, abort };
  };

  type Begun = ReturnType<typeof begin>;

  // Shows the outcome, puts the draft back if nothing came of it, and saves the chat.
  // `sent` is null for a picture turn: the attachments never left the box.
  const finish = async (out: Outcome, turn: Begun, base: UiMessage[], text: string, sent: Attachments | null) => {
    if (!vault) return;
    try {
      if (out.limited) {
        const limited = out.limited;
        setQuota((q) => ({ ...q, limited }));
      }
      if (turn.gen !== generation.current) return;
      const shown = out.show ? [...base, { ...turn.user, local: !out.save }, out.reply] : base;
      setMessages(shown);
      if (out.restoreDraft) {
        setDraft(text);
        if (sent) setAttach(sent);
      }
      if (out.notice) setNotice({ text: out.notice, tone: 'error' });
      if (out.save) {
        const stored = toStored(shown);
        const title = chats.find((c) => c.id === turn.id)?.title ?? titleFor(stored[0]);
        await vault.saveChat({ id: turn.id, title, createdAt: turn.started, updatedAt: Date.now(), messages: stored });
        setChatId(turn.id);
        setCreatedAt(turn.started);
        await refreshList(vault);
      }
    } catch {
      setNotice({ text: SAVE_FAILED, tone: 'error' });
    } finally {
      controller.current = null;
      setBusy(false);
    }
  };

  const send = async (text: string, base: UiMessage[] = messages, sent: Attachments = attach) => {
    if (!vault || busy || !sealed) return;
    setAttach(NO_ATTACHMENTS);
    let turn = startTurn();
    const begun = begin(text, base, sent, turn.reply);
    const onEvent = (e: SseEvent) => {
      turn = applyEvent(turn, e);
      if (begun.gen === generation.current) setMessages([...base, begun.user, turn.reply]);
    };

    let dropped = false;
    try {
      // Clerk tokens are short-lived, so get a fresh one for every message.
      const token = await account.getToken();
      if (!token) throw new Error('signed out');
      const history = requestMessages(toStored(base), text, sent);
      const { signal } = begun.abort;
      if (sealed.enabled) {
        const request = { messages: history, model: modelId as SealedModelId, plan: isPro ? ('pro' as const) : ('free' as const), country: sealed.country };
        await streamSealedChat(request, token, onEvent, signal, account.signOut);
      } else {
        await streamChat({ messages: history, model: modelId as ModelTier }, token, onEvent, signal, account.signOut);
      }
      dropped = !turn.finished && !turn.failure;
    } catch {
      dropped = true;
    }
    const out = settle(turn, { dropped, stopped: begun.abort.signal.aborted });
    if (turn.remainingToday !== undefined) setQuota({ remainingToday: turn.remainingToday });
    await finish(out, begun, base, text, sent);
  };

  // A picture turn: the description goes out alone, and attachments wait in the box for the next message.
  const makePicture = async (text: string, choice: PictureChoice, base: UiMessage[] = messages) => {
    if (!vault || busy) return;
    const reply: UiMessage = { id: crypto.randomUUID(), role: 'assistant', content: '', status: 'streaming', kind: 'picture' };
    const begun = begin(text, base, NO_ATTACHMENTS, reply);
    const job = { prompt: text, ...choice };
    let out: Outcome;
    try {
      const token = await account.getToken();
      if (!token) throw new Error('signed out');
      out = settlePicture(reply, await createPicture(job, token, account.signOut, begun.abort.signal), job);
    } catch {
      out = discard(reply, begun.abort.signal.aborted ? null : ERROR_COPY_PICTURE);
    }
    await finish(out, begun, base, text, null);
  };

  const submit = (text: string) => void (picture ? makePicture(text, picture) : send(text));

  const regenerate = (index: number) => {
    const point = retryPoint(messages, index);
    if (!point) return;
    if (point.picture) void makePicture(point.text, point.picture, point.before);
    else void send(point.text, point.before, point.attach);
  };

  // An edit changes the words; any pictures or files on that message go with it again,
  // and a description that made a picture makes a new one.
  const editMessage = (index: number, text: string) => {
    const old = messages[index];
    const made = messages[index + 1]?.made;
    if (made) void makePicture(text, { model: made.model, size: made.size }, editPoint(messages, index));
    else void send(text, editPoint(messages, index), { images: old?.images ?? [], files: old?.files ?? [] });
  };

  const voiceToText = async (audio: Blob): Promise<string> => {
    const token = await account.getToken();
    if (!token) throw new Error('signed out');
    return transcribe(audio, token, account.signOut, sealed?.enabled);
  };

  const deleteReply = async (index: number) => {
    if (!vault || busy || !chatId) return;
    const next = deleteExchange(messages, index);
    const stored = toStored(next);
    try {
      if (stored.length === 0) {
        await vault.deleteChat(chatId);
        newChat();
      } else {
        const title = chats.find((c) => c.id === chatId)?.title ?? titleFor(stored[0]);
        await vault.saveChat({ id: chatId, title, createdAt, updatedAt: Date.now(), messages: stored });
        setMessages(next);
      }
      await refreshList(vault);
    } catch {
      setNotice({ text: SAVE_FAILED, tone: 'error' });
    }
  };

  const renameChat = async (id: string, title: string) => {
    if (!vault) return;
    await vault.renameChat(id, title);
    await refreshList(vault);
  };

  const deleteChat = async (id: string) => {
    if (!vault || busy || !window.confirm('Delete this chat? This cannot be undone.')) return;
    await vault.deleteChat(id);
    if (id === chatId) newChat();
    await refreshList(vault);
  };

  const wipeAll = async () => {
    if (!vault || busy || !window.confirm('Delete every chat on this device? This cannot be undone.')) return;
    bringing.current?.abort();
    await vault.wipe();
    showList([]);
    newChat();
    try {
      await wipeOldChats(userId);
    } catch {
      setNotice({ text: OLD_CHATS_LEFT, tone: 'error' });
    }
  };

  const exportChats = async () => {
    if (!vault) return;
    const all = await vault.exportAll();
    if (all.length === 0) return setNotice({ text: 'There are no chats to export yet.', tone: 'info' });
    download(`libertino-chats-${new Date().toISOString().slice(0, DATE_CHARS)}.json`, toBackupFile(all));
    setNotice({ text: `Exported ${plural(all.length, 'chat')}. The file isn't encrypted, so keep it somewhere safe.`, tone: 'info' });
  };

  const importChats = async (file: File) => {
    if (!vault || busy) return;
    try {
      const incoming = readBackupFile(await file.text());
      const toSave = planImport(incoming, chats);
      await Promise.all(toSave.map((chat) => vault.saveChat(chat)));
      await refreshList(vault);
      setNotice({ text: toSave.length ? `Imported ${plural(toSave.length, 'chat')}.` : 'Those chats are already on this device.', tone: 'info' });
    } catch (e) {
      setNotice({ text: e instanceof Error ? e.message : 'That file could not be imported.', tone: 'error' });
    }
  };

  const signOut = () => account.signOut();

  const closePro = useCallback(() => setProOpen(false), []);
  const stop = () => controller.current?.abort();
  const title = chats.find((c) => c.id === chatId)?.title ?? 'New chat';
  const isEmpty = messages.length === 0;

  return (
    <div className="app" data-sidebar={sidebarOpen ? 'open' : 'closed'} data-drawer={drawerOpen ? 'open' : 'closed'}>
      <AgeGate />
      <Sidebar
        chats={chats}
        now={listedAt}
        activeId={chatId}
        onNew={newChat}
        onOpen={openChat}
        onRename={renameChat}
        onDelete={deleteChat}
        onHide={() => (drawerOpen ? setDrawerOpen(false) : showSidebar(false))}
        account={{ email: account.email, isPro, busy, onPro: () => setProOpen(true), onExport: exportChats, onImport: importChats, onWipe: wipeAll, onSignOut: signOut }}
      />
      <button type="button" className="scrim" aria-label="Close chats" tabIndex={-1} onClick={() => setDrawerOpen(false)} />
      <main className="panel">
        <TopBar
          title={title}
          quota={quota}
          busy={busy}
          onShowSidebar={() => showSidebar(true)}
          onOpenDrawer={() => setDrawerOpen(true)}
          onNew={newChat}
          isPro={isPro}
          onPro={() => setProOpen(true)}
        />
        <div className="thread" ref={thread} onScroll={onThreadScroll} data-empty={isEmpty}>
          {isEmpty ? (
            <Welcome />
          ) : (
            <MessageList messages={messages} busy={busy} onRegenerate={regenerate} onDelete={deleteReply} onEdit={editMessage} />
          )}
        </div>
        <div className="composer-area">
          <div className="composer-inner">
            {notice ? (
              <p className={notice.tone === 'error' ? 'error' : 'notice-line'} role={notice.tone === 'error' ? 'alert' : 'status'}>
                {notice.text}
              </p>
            ) : null}
            {isEmpty ? <Pixel name="rooster" size={36} className="composer-bird" /> : null}
            <Composer
              ready={Boolean(vault) && sealed !== null}
              busy={busy}
              draft={draft}
              onDraft={setDraft}
              attach={attach}
              onAttach={setAttach}
              onTranscribe={voiceToText}
              onSend={submit}
              onStop={stop}
              models={models}
              model={modelId}
              sealed={Boolean(sealed?.enabled)}
              onModel={setModel}
              isPro={isPro}
              onPro={() => setProOpen(true)}
              picture={picture}
              onPicture={setPicture}
            />
            {isEmpty ? <Starters onPick={setDraft} /> : null}
            <p className="composer-foot">{sealed?.enabled ? <SealBadge /> : null}
              Libertino can make mistakes. Your chats stay on this device.</p>
          </div>
        </div>
      </main>
      {proOpen ? <ProDialog billing={billing} getToken={account.getToken} onClose={closePro} startOn={wanted ?? undefined} /> : null}
    </div>
  );
}
