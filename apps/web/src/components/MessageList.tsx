'use client';
import { IMAGE_MODELS, IMAGE_SIZES, MODELS } from '@libertino/contracts';
import { useState } from 'react';
import type { MadePicture } from '@/lib/attachments';
import type { UiMessage } from '@/lib/chatSession';
import { useCopy } from '@/hooks/useCopy';
import { AbortNotice } from './AbortNotice';
import { CrisisCard } from './CrisisCard';
import { Reply } from './Reply';
import { Pixel } from './Pixel';

type Actions = {
  busy: boolean;
  onRegenerate: (index: number) => void;
  onDelete: (index: number) => void;
  onEdit: (index: number, text: string) => void;
};

function CopyButton({ text, label }: { text: string; label: string }) {
  const { copied, copy } = useCopy();
  return (
    <button type="button" className="icon-btn" aria-label={copied ? 'Copied' : label} onClick={() => copy(text)}>
      {copied ? <Pixel name="check" /> : <Pixel name="copy" />}
    </button>
  );
}

function SentAttachments({ m }: { m: UiMessage }) {
  if (!m.images?.length && !m.files?.length) return null;
  return (
    <ul className="sent-attachments">
      {(m.images ?? []).map((url, i) => (
        <li key={`img-${i}`} className="sent-thumb">
          {/* eslint-disable-next-line @next/next/no-img-element -- a local data URL, nothing to optimize */}
          <img src={url} alt={`Picture ${i + 1} you sent`} />
        </li>
      ))}
      {(m.files ?? []).map((file, i) => (
        <li key={`file-${i}`} className="attach-file">
          <Pixel name="doc" />
          <span className="attach-name">{file.name}</span>
        </li>
      ))}
    </ul>
  );
}

const EXTENSION: Record<string, string> = { 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const fileNameFor = (url: string) => `libertino-picture.${EXTENSION[url.slice('data:'.length, url.indexOf(';'))] ?? 'png'}`;

function PictureFrame({ made }: { made: MadePicture }) {
  const { width, height } = IMAGE_SIZES[made.size];
  return (
    <figure className="made-picture" style={{ aspectRatio: `${width} / ${height}` }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a local data URL, nothing to optimize */}
      <img src={made.url} alt={made.prompt} width={width} height={height} />
      <figcaption className="made-picture-caption">Made with {IMAGE_MODELS[made.model].label}</figcaption>
    </figure>
  );
}

function PictureWaiting() {
  return (
    <div className="made-picture made-picture-waiting" role="status">
      <span className="typing">Making your picture…</span>
    </div>
  );
}

function UserMessage({ m, index, busy, onEdit }: { m: UiMessage; index: number } & Pick<Actions, 'busy' | 'onEdit'>) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(m.content);
  const carriesMore = Boolean(m.images?.length || m.files?.length);
  if (editing) {
    const save = () => {
      const next = text.trim();
      if (!next && !carriesMore) return;
      setEditing(false);
      onEdit(index, next);
    };
    return (
      <div className="msg-user msg-edit">
        <label className="sr-only" htmlFor={`edit-${m.id}`}>Edit message</label>
        <textarea id={`edit-${m.id}`} value={text} onChange={(e) => setText(e.target.value)} autoFocus />
        <div className="msg-edit-actions">
          <button type="button" className="btn btn-sm" onClick={() => setEditing(false)}>Cancel</button>
          <button type="button" className="btn btn-dark btn-sm" onClick={save} disabled={busy || (!text.trim() && !carriesMore)}>Send</button>
        </div>
      </div>
    );
  }
  return (
    <div className="msg-user">
      <SentAttachments m={m} />
      {m.content ? <div className="bubble">{m.content}</div> : null}
      <div className="msg-actions">
        {m.content ? <CopyButton text={m.content} label="Copy message" /> : null}
        {m.local ? null : (
          <button
            type="button"
            className="icon-btn"
            aria-label="Edit message"
            disabled={busy}
            onClick={() => {
              setText(m.content);
              setEditing(true);
            }}
          >
            <Pixel name="pen" />
          </button>
        )}
      </div>
    </div>
  );
}

function AssistantMessage({ m, index, isLast, busy, onRegenerate, onDelete }: { m: UiMessage; index: number; isLast: boolean } & Omit<Actions, 'onEdit'>) {
  const settled = m.status !== 'streaming';
  const removed = m.status === 'removed';
  const picture = m.kind === 'picture';
  const waiting = m.status === 'streaming' && !m.content;
  return (
    <div className="msg-assistant">
      <Pixel name="mark" size={26} className="msg-torch" />
      {m.crisis ? <CrisisCard lines={m.crisis} /> : null}
      {removed && m.abortReason ? <AbortNotice reason={m.abortReason} picture={picture} /> : null}
      {!removed && m.content ? <Reply text={m.content} /> : null}
      {m.made ? <PictureFrame made={m.made} /> : null}
      {waiting && picture ? <PictureWaiting /> : null}
      {waiting && !picture ? <p className="typing">Thinking…</p> : null}
      {m.answeredBy && !removed ? <p className="msg-tag">Answered by {MODELS.find((x) => x.id === m.answeredBy)?.name}</p> : null}
      {m.status === 'cut_off' ? <p className="msg-tag">Reply cut off.</p> : null}
      {settled && !m.local ? (
        <div className="msg-actions">
          {m.content && !removed ? <CopyButton text={m.content} label="Copy reply" /> : null}
          {m.made ? (
            <a className="icon-btn" href={m.made.url} download={fileNameFor(m.made.url)} aria-label="Download picture">
              <Pixel name="download" />
            </a>
          ) : null}
          {isLast ? (
            <button type="button" className="icon-btn" aria-label={picture ? 'Make another picture' : 'Regenerate reply'} disabled={busy} onClick={() => onRegenerate(index)}>
              <Pixel name="retry" />
            </button>
          ) : null}
          <button type="button" className="icon-btn" aria-label="Delete reply and your message" disabled={busy} onClick={() => onDelete(index)}>
            <Pixel name="trash" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function MessageList({ messages, ...actions }: { messages: UiMessage[] } & Actions) {
  const last = messages.length - 1;
  return (
    <div className="thread-inner" aria-live="polite">
      {messages.map((m, i) =>
        m.role === 'user' ? (
          <UserMessage key={m.id} m={m} index={i} busy={actions.busy} onEdit={actions.onEdit} />
        ) : (
          <AssistantMessage key={m.id} m={m} index={i} isLast={i === last} busy={actions.busy} onRegenerate={actions.onRegenerate} onDelete={actions.onDelete} />
        ),
      )}
    </div>
  );
}
