'use client';
import { KEEP_DAYS, type Creation, type CreationKind } from '@libertino/contracts';
import { useRef, useState } from 'react';
import { Pixel } from '@/components/Pixel';
import { formatDay } from '@/lib/billingClient';
import { uploadFile, UPLOAD_FAILED } from '@/lib/studioClient';

const NAMES: Record<CreationKind, string> = { image: 'Picture', video: 'Video', voice: 'Voice', song: 'Song' };
const ICONS: Record<CreationKind, string> = { image: 'picture', video: 'next', voice: 'mic', song: 'spark' };
const SECONDS_PER_MINUTE = 60;

const clock = (seconds: number) => `${Math.floor(seconds / SECONDS_PER_MINUTE)}:${String(Math.round(seconds) % SECONDS_PER_MINUTE).padStart(2, '0')}`;
const titleOf = (c: Creation) => (c.source === 'upload' ? `Your ${NAMES[c.kind].toLowerCase()}` : c.source === 'editor' ? `Edited ${NAMES[c.kind].toLowerCase()}` : NAMES[c.kind]);
// "google/veo-3.1-lite" reads as "veo 3.1 lite".
const modelOf = (c: Creation) => c.model?.split('/').at(-1)?.replaceAll('-', ' ');

function Shown({ creation }: { creation: Creation }) {
  const { kind, url, status } = creation;
  if (status !== 'done' || !url) return <span className="made-wait"><Pixel name={status === 'failed' ? 'warn' : ICONS[kind]} size={36} />{status === 'failed' ? creation.problem : 'We’re making this now'}</span>;
  if (kind === 'image') {
    return (
      <a href={url} target="_blank" rel="noreferrer">
        {/* eslint-disable-next-line @next/next/no-img-element -- comes from the gateway as it is */}
        <img src={url} alt={`${titleOf(creation)} from ${formatDay(creation.createdAt)}`} loading="lazy" />
      </a>
    );
  }
  if (kind === 'video') return <video src={url} controls playsInline preload="metadata" aria-label={titleOf(creation)} />;
  return <span className="made-wait"><Pixel name={ICONS[kind]} size={36} /><audio src={url} controls preload="metadata" aria-label={titleOf(creation)} /></span>;
}

function Tile({ creation, onRemove }: { creation: Creation; onRemove: (id: string) => Promise<string | null> }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    const wrong = await onRemove(creation.id);
    if (!wrong) return;
    setProblem(wrong);
    setBusy(false);
    setAsking(false);
  };
  const price = creation.refunded ? 'Credits returned' : creation.credits > 0 ? `${creation.credits} ${creation.credits === 1 ? 'credit' : 'credits'}` : 'No credits used';
  return (
    <li className="made">
      <div className="made-shown"><Shown creation={creation} /></div>
      <div className="made-about">
        <b>{titleOf(creation)}{creation.seconds ? <span>{clock(creation.seconds)}</span> : null}</b>
        <small>{[modelOf(creation), price].filter(Boolean).join(', ')}</small>
        {creation.url ? <small>Kept until {formatDay(creation.expiresAt)}</small> : null}
        {problem ? <small className="error" role="alert">{problem}</small> : null}
      </div>
      {creation.status === 'working' ? null : asking ? (
        <div className="made-do">
          <span>Delete it for good?</span>
          <button type="button" data-tone="danger" disabled={busy} onClick={() => void remove()}>Delete</button>
          <button type="button" disabled={busy} onClick={() => setAsking(false)}>Keep it</button>
        </div>
      ) : (
        <div className="made-do">
          {creation.url ? <a href={`${creation.url}?download`}><Pixel name="download" />Download</a> : null}
          <button type="button" onClick={() => setAsking(true)}><Pixel name="trash" />Delete</button>
        </div>
      )}
    </li>
  );
}

type Props = {
  gallery: { creations: Creation[]; next: string | null } | null;
  canAdd: boolean;
  onAdded: () => Promise<unknown>;
  onMore: () => Promise<void>;
  onRemove: (id: string) => Promise<string | null>;
  withToken: <T>(run: (token: string) => Promise<T>) => Promise<T | null>;
};

export function Gallery({ gallery, canAdd, onAdded, onMore, onRemove, withToken }: Props) {
  const picker = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const add = async (file: File) => {
    setAdding(true);
    setProblem(null);
    try {
      if (!(await withToken((t) => uploadFile(file, t)))) throw new Error(UPLOAD_FAILED);
      await onAdded();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : UPLOAD_FAILED);
    }
    setAdding(false);
  };

  return (
    <section className="studio-gallery" aria-labelledby="gallery">
      <div className="studio-head">
        <div>
          <h2 id="gallery">Your gallery</h2>
          <p>Everything you make in your chats is here for {KEEP_DAYS} days, so please download anything you’d like to keep. Anyone you give a link to can open that file.</p>
        </div>
        {canAdd ? <button type="button" className="btn btn-line" disabled={adding} onClick={() => picker.current?.click()}><Pixel name="plus" />{adding ? 'Adding…' : 'Add a file'}</button> : null}
        <input
          ref={picker}
          type="file"
          accept="image/*,video/*,audio/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void add(file);
          }}
        />
      </div>
      {problem ? <p className="error" role="alert">{problem}</p> : null}
      {gallery?.creations.length ? <ul>{gallery.creations.map((c) => <Tile key={c.id} creation={c} onRemove={onRemove} />)}</ul> : null}
      {gallery && !gallery.creations.length ? <p className="studio-empty">There’s nothing here yet. Once you’ve added credits and connected your chat, ask for a picture and it will show up here.</p> : null}
      {gallery?.next ? <button type="button" className="btn btn-line" onClick={() => void onMore()}>Show more</button> : null}
    </section>
  );
}
