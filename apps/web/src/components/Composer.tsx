'use client';
import { MAX_IMAGE_PROMPT_CHARS, MAX_IMAGES_PER_MESSAGE, MAX_MESSAGE_CHARS } from '@libertino/contracts';
import { ArrowUp, Check, ChevronDown, FileText, ImageIcon, LoaderCircle, Mic, Paperclip, Square, X } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react';
import { usePopover } from '@/hooks/usePopover';
import { ACCEPT, type Attachments, hasAttachments, MAX_FILES_PER_MESSAGE, withFiles } from '@/lib/attachments';
import { readAttachment } from '@/lib/readAttachment';
import type { PictureChoice } from '@/lib/chatSession';
import { canRecord, startRecording, type Recording } from '@/lib/voiceRecorder';
import { PictureControls } from './PictureControls';

const MAX_CHARS = 32_000;
const SECOND_MS = 1000;
const SECONDS_PER_MINUTE = 60;
const CLOCK_DIGITS = 2;
const TICK_MS = 250;
const TOO_MANY_PICTURES = `You can add up to ${MAX_IMAGES_PER_MESSAGE} pictures to one message.`;
const TOO_MANY_FILES = `You can add up to ${MAX_FILES_PER_MESSAGE} files to one message.`;
const TOO_LONG = 'That is more text than one message can hold. Remove a file or shorten it.';
const PROMPT_TOO_LONG = `A picture description can be up to ${MAX_IMAGE_PROMPT_CHARS.toLocaleString('en-US')} characters.`;

export type PickableModel = { id: string; name: string; hint: string; pro: boolean };

type Props = {
  ready: boolean;
  busy: boolean;
  draft: string;
  onDraft: (text: string) => void;
  attach: Attachments;
  onAttach: (attach: Attachments) => void;
  onTranscribe: (audio: Blob) => Promise<string>;
  onSend: (text: string) => void;
  onStop: () => void;
  models: PickableModel[];
  model: string;
  onModel: (model: string) => void;
  // The chat is sealed. Pictures are not, so making one says so.
  sealed: boolean;
  isPro: boolean;
  // Opens the Pro dialog, for a free account that picks a Pro model.
  onPro: () => void;
  // Set while the box makes pictures instead of chatting.
  picture: PictureChoice | null;
  onPicture: (choice: PictureChoice | null) => void;
};

const FIRST_PICTURE: PictureChoice = { model: 'flux-schnell', size: 'square' };

function ModelPicker({ models, model, onModel, isPro, onPro }: Pick<Props, 'models' | 'model' | 'onModel' | 'isPro' | 'onPro'>) {
  const { open: menuOpen, setOpen: setMenuOpen, toggle: toggleMenu, ref: menuRef } = usePopover<HTMLDivElement>();
  const current = models.find((m) => m.id === model) ?? models[0];
  const option = (m: PickableModel) => (
    <button
      key={m.id}
      type="button"
      role="menuitemradio"
      aria-checked={m.id === model}
      className="menu-item model-option"
      onClick={() => {
        setMenuOpen(false);
        if (m.pro && !isPro) onPro();
        else onModel(m.id);
      }}
    >
      <span className="model-option-name">
        {m.name}
        {m.pro ? <span className="pro-badge">Pro</span> : null}
        {m.id === model ? <Check size={16} className="model-check" aria-hidden /> : null}
      </span>
      <span className="model-option-hint">{m.hint}</span>
    </button>
  );
  return (
    <div ref={menuRef} style={{ position: 'relative' }}>
      {menuOpen ? (
        <div className="menu model-menu" role="menu" aria-label="Model">
          <p className="model-group">Free</p>
          {models.filter((m) => !m.pro).map(option)}
          <p className="model-group">Pro</p>
          {models.filter((m) => m.pro).map(option)}
        </div>
      ) : null}
      <button type="button" className="model-pill" aria-haspopup="menu" aria-expanded={menuOpen} aria-label={`Model: ${current.name}`} onClick={toggleMenu}>
        {current.name}
        <ChevronDown size={16} aria-hidden />
      </button>
    </div>
  );
}

function AttachmentTray({ attach, onAttach }: Pick<Props, 'attach' | 'onAttach'>) {
  if (!hasAttachments(attach)) return null;
  return (
    <ul className="attach-tray" aria-label="Attached">
      {attach.images.map((url, i) => (
        <li key={`img-${i}`} className="attach-thumb">
          {/* eslint-disable-next-line @next/next/no-img-element -- a local data URL, nothing to optimize */}
          <img src={url} alt={`Picture ${i + 1}`} />
          <button
            type="button"
            className="attach-remove"
            aria-label={`Remove picture ${i + 1}`}
            onClick={() => onAttach({ ...attach, images: attach.images.filter((_, j) => j !== i) })}
          >
            <X size={14} aria-hidden />
          </button>
        </li>
      ))}
      {attach.files.map((file, i) => (
        <li key={`file-${i}`} className="attach-file">
          <FileText size={16} aria-hidden />
          <span className="attach-name">{file.name}</span>
          <button
            type="button"
            className="attach-remove"
            aria-label={`Remove ${file.name}`}
            onClick={() => onAttach({ ...attach, files: attach.files.filter((_, j) => j !== i) })}
          >
            <X size={14} aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

type Voice = { state: 'idle' } | { state: 'recording'; since: number } | { state: 'working' };

const clock = (ms: number) => {
  const total = Math.floor(ms / SECOND_MS);
  return `${Math.floor(total / SECONDS_PER_MINUTE)}:${String(total % SECONDS_PER_MINUTE).padStart(CLOCK_DIGITS, '0')}`;
};

function useVoice(onText: (text: string) => void, onError: (message: string) => void, onTranscribe: Props['onTranscribe']) {
  const [voice, setVoice] = useState<Voice>({ state: 'idle' });
  const [now, setNow] = useState(0);
  const recording = useRef<Recording | null>(null);

  useEffect(() => {
    if (voice.state !== 'recording') return;
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, [voice.state]);

  useEffect(() => () => recording.current?.cancel(), []);

  const finish = async () => {
    const current = recording.current;
    if (!current) return;
    recording.current = null;
    setVoice({ state: 'working' });
    try {
      const audio = await current.stop();
      const text = await onTranscribe(audio);
      if (text) onText(text);
      else onError("Didn't catch any words. Try again.");
    } catch (error) {
      onError(error instanceof Error ? error.message : "Couldn't turn that recording into text.");
    } finally {
      setVoice({ state: 'idle' });
    }
  };

  const start = async () => {
    try {
      recording.current = await startRecording(() => void finish());
      const since = Date.now();
      setNow(since);
      setVoice({ state: 'recording', since });
    } catch (error) {
      onError(error instanceof Error ? error.message : "Couldn't start recording.");
    }
  };

  const cancel = () => {
    recording.current?.cancel();
    recording.current = null;
    setVoice({ state: 'idle' });
  };

  return { voice, elapsed: voice.state === 'recording' ? now - voice.since : 0, start, finish, cancel };
}

type VoiceProps = {
  voice: Voice;
  elapsed: number;
  micReady: boolean;
  ready: boolean;
  onStart: () => Promise<void>;
  onFinish: () => Promise<void>;
  onCancel: () => void;
};

function VoiceControls({ voice, elapsed, micReady, ready, onStart, onFinish, onCancel }: VoiceProps) {
  if (voice.state === 'recording') {
    return (
      <>
        <span className="rec-time" aria-live="polite">
          <span className="rec-dot" aria-hidden />
          {clock(elapsed)}
        </span>
        <button type="button" className="tool-btn" aria-label="Cancel recording" onClick={onCancel}>
          <X size={18} aria-hidden />
        </button>
        <button type="button" className="tool-btn rec-stop" aria-label="Stop and use recording" onClick={() => void onFinish()}>
          <Check size={18} aria-hidden />
        </button>
      </>
    );
  }
  if (!micReady) return null;
  const working = voice.state === 'working';
  return (
    <button
      type="button"
      className="tool-btn"
      aria-label={working ? 'Turning speech into text' : 'Talk instead of typing'}
      title="Talk instead of typing"
      disabled={!ready || working}
      onClick={() => void onStart()}
    >
      {working ? <LoaderCircle size={18} className="spin" aria-hidden /> : <Mic size={18} aria-hidden />}
    </button>
  );
}

export function Composer({ ready, busy, draft, onDraft, attach, onAttach, onTranscribe, onSend, onStop, models, model, onModel, sealed, isPro, onPro, picture, onPicture }: Props) {
  const [composing, setComposing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  // The chat page renders only in the browser, so this can be read right away.
  const [micReady] = useState(canRecord);
  const picker = useRef<HTMLInputElement>(null);

  const appendText = (text: string) => onDraft(draft.trim() ? `${draft.trimEnd()} ${text}` : text);
  const { voice, elapsed, start, finish, cancel } = useVoice(appendText, setProblem, onTranscribe);

  const tooLong = picture ? draft.trim().length > MAX_IMAGE_PROMPT_CHARS : withFiles(draft.trim(), attach.files).length > MAX_MESSAGE_CHARS;
  const hasContent = draft.trim().length > 0 || (!picture && hasAttachments(attach));
  const canSend = ready && !busy && !reading && voice.state === 'idle' && hasContent && !tooLong;

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (canSend) {
      setProblem(null);
      onSend(draft.trim());
    }
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !composing) submit(e);
  };

  // Adds one file, or says why it can't, and returns what is attached afterwards.
  const addOne = async (current: Attachments, file: File): Promise<Attachments> => {
    try {
      const picked = await readAttachment(file);
      if (picked.kind === 'image') {
        if (current.images.length < MAX_IMAGES_PER_MESSAGE) return { ...current, images: [...current.images, picked.url] };
        setProblem(TOO_MANY_PICTURES);
        return current;
      }
      if (current.files.length >= MAX_FILES_PER_MESSAGE) {
        setProblem(TOO_MANY_FILES);
        return current;
      }
      const next = { ...current, files: [...current.files, picked.file] };
      if (withFiles(draft.trim(), next.files).length <= MAX_MESSAGE_CHARS) return next;
      setProblem(TOO_LONG);
      return current;
    } catch (error) {
      setProblem(`${file.name}: ${error instanceof Error ? error.message : "Couldn't read that file."}`);
      return current;
    }
  };

  // One file at a time, each building on the last, so nothing picked together is lost.
  const addFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setProblem(null);
    setReading(true);
    try {
      await files.reduce(async (before: Promise<Attachments>, file) => {
        const current = await before;
        const next = await addOne(current, file);
        if (next !== current) onAttach(next);
        return next;
      }, Promise.resolve(attach));
    } finally {
      setReading(false);
    }
  };

  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (picker.current) picker.current.value = '';
    void addFiles(files);
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files);
    if (files.length === 0) return;
    e.preventDefault();
    void addFiles(files);
  };

  const recordingNow = voice.state === 'recording';
  const idlePlaceholder = picture ? 'Describe the picture you want…' : 'Ask anything privately…';
  return (
    <form className="composer" onSubmit={submit} data-mode={picture ? 'picture' : 'chat'}>
      {picture ? null : <AttachmentTray attach={attach} onAttach={onAttach} />}
      <textarea
        aria-label={picture ? 'Picture description' : 'Message'}
        placeholder={recordingNow ? 'Listening…' : idlePlaceholder}
        rows={2}
        value={draft}
        maxLength={MAX_CHARS}
        disabled={!ready}
        onChange={(e) => onDraft(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
      />
      {picture && sealed ? <p className="composer-note">Pictures aren&apos;t sealed. The description goes through our server to the picture maker.</p> : null}
      {problem || tooLong ? (
        <p className="composer-problem" role="alert">
          {problem ?? (picture ? PROMPT_TOO_LONG : TOO_LONG)}
        </p>
      ) : null}
      <div className="composer-bar">
        <div className="composer-tools">
          <input ref={picker} type="file" multiple accept={ACCEPT} hidden onChange={onPick} data-testid="attach-input" />
          {picture ? null : (
            <button
              type="button"
              className="tool-btn"
              aria-label="Attach pictures or files"
              title="Attach pictures or files"
              disabled={!ready || reading}
              onClick={() => picker.current?.click()}
            >
              {reading ? <LoaderCircle size={18} className="spin" aria-hidden /> : <Paperclip size={18} aria-hidden />}
            </button>
          )}
          <button
            type="button"
            className="tool-btn picture-toggle"
            aria-pressed={picture !== null}
            aria-label="Create image"
            title={picture ? 'Back to chat' : 'Create image'}
            disabled={!ready || busy}
            onClick={() => onPicture(picture ? null : FIRST_PICTURE)}
          >
            <ImageIcon size={18} aria-hidden />
            {picture ? <span className="picture-toggle-label">Create image</span> : null}
          </button>
          {picture ? (
            <PictureControls choice={picture} onChoice={onPicture} isPro={isPro} onPro={onPro} />
          ) : (
            <ModelPicker models={models} model={model} onModel={onModel} isPro={isPro} onPro={onPro} />
          )}
        </div>
        <div className="composer-tools">
          <VoiceControls voice={voice} elapsed={elapsed} micReady={micReady} ready={ready} onStart={start} onFinish={finish} onCancel={cancel} />
          {/* Separate keys: reusing one DOM button would turn Stop into a submit mid-click and resend. */}
          {busy ? (
            <button key="stop" type="button" className="send-btn" aria-label="Stop" onClick={onStop}>
              <Square size={16} fill="currentColor" aria-hidden />
            </button>
          ) : (
            <button key="send" type="submit" className="send-btn" aria-label={picture ? 'Make picture' : 'Send'} disabled={!canSend}>
              <ArrowUp size={20} strokeWidth={2.2} aria-hidden />
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
