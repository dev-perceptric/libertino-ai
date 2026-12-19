'use client';
import Link from 'next/link';
import {
  CalendarDays,
  Check,
  CircleDot,
  ClipboardType,
  Copy,
  FileDown,
  ListOrdered,
  MonitorCheck,
  FileInput,
  FileText,
  Gauge,
  Hash,
  History,
  Keyboard,
  LayoutTemplate,
  ListChecks,
  Mail,
  MessageSquareText,
  Mic,
  Pause,
  Play,
  ShieldAlert,
  Sparkles,
  Square,
  Stethoscope,
  Timer,
  Trash2,
  UserRound,
  Video,
} from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MAX_BACKGROUND_CHARS,
  MAX_CLINICIAN_NOTES_CHARS,
  MAX_TRANSCRIPT_CHARS,
  NOTE_STYLES,
  isNoteStyle,
  isSpecialty,
  type EmLevel,
  type IcdCode,
  type NoteStyle,
  type ScribeUsage,
  type Specialty,
} from '@libertino/contracts';
import { FormError } from './AuthShell';
import { CodesPanel, codesAsText, type CodesStatus } from './CodesPanel';
import { DocumentsPanel } from './DocumentsPanel';
import { PdfFormPanel } from './PdfFormPanel';
import { EditWithAi, LearnFromEdits } from './NoteAssist';
import { PrevisitPanel } from './PrevisitPanel';
import { VisitLevel, emAsText, type EmPatient, type EmStatus } from './VisitLevel';
import { AppShell, PageBody, ShellLoading } from './AppShell';
import { Badge, Empty, IconButton, Prop, Props, TabPanel, Tabs, type TabItem } from './ui';
import { useScribeUser } from './useScribeUser';
import { noteAsText, noteChanged, parseNote } from '@/lib/noteSections';
import { usePreferences } from '@/lib/notePreferences';
import { earlierVisits, knownPatients } from '@/lib/patientHistory';
import { EHR_PRESETS, copyRich, downloadFile, exportFileName, formatNote, formatSection, noteHtml, visitsText, type ExportVisit } from '@/lib/ehrExport';
import { useEhrSettings } from '@/lib/ehrSettings';
import { ScribeApiError, getUsage, suggestCodes, suggestEm, transcribeSegment, writeNote } from '@/lib/scribeApi';
import { formatFrom, formatValue, useTemplates, type NoteFormat } from '@/lib/noteTemplates';
import { SCRIBE_HOME, type ScribeUser } from '@/lib/scribeAuth';
import { canRecordComputerSound, canRecordVisits, startVisitRecorder, type VisitRecorder } from '@/lib/visitRecorder';
import { openVisitVault, type NoteSection, type SavedDocument, type Visit, type VisitSummary, type VisitVault } from '@/lib/visitVault';

type VisitTab = 'note' | 'codes' | 'letters' | 'forms' | 'transcript';

type Stage = 'ready' | 'recording' | 'paused' | 'finishing' | 'review' | 'writing' | 'done';

// A part is tried this many times before it's set aside for a manual retry.
const UPLOAD_TRIES = 3;
const RETRY_WAIT_MS = 1500;
const SECOND_MS = 1000;
const SECONDS_PER_MINUTE = 60;
const COPIED_MS = 1800;
const LEVEL_BARS = 18;
const CLOCK_DIGITS = 2;
// The clock redraws four times a second so it never looks stuck.
const CLOCK_TICK_MS = 250;
const MIN_SECTION_ROWS = 2;
const MAX_PATIENT_CHARS = 40;

const RECORDING_LABEL: Record<'recording' | 'paused' | 'finishing', string> = {
  recording: 'Recording',
  paused: 'Paused',
  finishing: 'Finishing up',
};

const ERROR_COPY: Record<ScribeApiError['code'], string> = {
  unauthorized: 'Your session ended. Log in again to keep going.',
  quota_exceeded: "You've used this month's free notes. Your transcript is saved. Upgrade to Pro for unlimited notes, or write it next month.",
  rate_limited: 'Too many requests at once. Wait a minute, then try again.',
  provider_failed: "The note writer didn't answer. Your transcript is saved. Try again in a moment.",
  network: 'The connection dropped. Check your internet, then try again.',
  invalid_request: 'Something in this visit could not be sent. Check the transcript isn\'t empty, then try again.',
  billing_unavailable: 'Something went wrong. Try again.',
  already_subscribed: 'Something went wrong. Try again.',
  no_seats: 'Something went wrong. Try again.',
  not_team_owner: 'Something went wrong. Try again.',
};

const messageFor = (error: unknown) => (error instanceof ScribeApiError ? ERROR_COPY[error.code] : ERROR_COPY.network);

const clock = (ms: number) => {
  const total = Math.floor(ms / SECOND_MS);
  const minutes = Math.floor(total / SECONDS_PER_MINUTE);
  return `${minutes}:${String(total % SECONDS_PER_MINUTE).padStart(CLOCK_DIGITS, '0')}`;
};

const timeLabel = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const elapsedSince = (since: number) => Date.now() - since;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function VisitScreen() {
  const { user } = useScribeUser({ needsOnboarding: true });
  if (!user) return <ShellLoading />;
  return <VisitWorkspace user={user} />;
}

function VisitWorkspace({ user }: { user: ScribeUser }) {
  const router = useRouter();
  const params = useSearchParams();
  const openId = params.get('id');
  const specialty: Specialty = isSpecialty(user.specialty) ? user.specialty : 'Other';
  const defaultStyle: NoteStyle = isNoteStyle(user.noteStyle) ? user.noteStyle : 'soap';

  const [stage, setStage] = useState<Stage>(openId ? 'done' : 'ready');
  const [visit, setVisit] = useState<Visit | null>(null);
  const [consent, setConsent] = useState(false);
  const [title, setTitle] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [parts, setParts] = useState<string[]>([]);
  const [pendingParts, setPendingParts] = useState(0);
  const [failedParts, setFailedParts] = useState<number[]>([]);
  const [transcript, setTranscript] = useState('');
  const [clinicianNotes, setClinicianNotes] = useState('');
  const [format, setFormat] = useState<NoteFormat>({ kind: 'style', style: defaultStyle });
  const [codes, setCodes] = useState<IcdCode[]>([]);
  const [codesStatus, setCodesStatus] = useState<CodesStatus>('idle');
  const templates = useTemplates();
  const ehr = useEhrSettings();
  // Which section is next when copying one section at a time, or null when not doing that.
  const [step, setStep] = useState<number | null>(null);
  // A template deleted since this visit was written falls back to the default style.
  const template = format.kind === 'template' ? templates.find((item) => item.id === format.id) : undefined;
  const noteStyle: NoteStyle = format.kind === 'style' ? format.style : defaultStyle;
  const [draft, setDraft] = useState('');
  const [sections, setSections] = useState<NoteSection[]>([]);
  const [error, setError] = useState('');
  const [usage, setUsage] = useState<ScribeUsage | null>(null);
  const [copied, setCopied] = useState('');
  const [loaded, setLoaded] = useState(!openId);
  const [tab, setTab] = useState<VisitTab>(openId ? 'note' : 'transcript');
  const [patient, setPatient] = useState('');
  const [previsit, setPrevisit] = useState('');
  const [summaries, setSummaries] = useState<VisitSummary[]>([]);
  const [computerSound, setComputerSound] = useState(false);
  const [em, setEm] = useState<EmLevel | null | undefined>(undefined);
  const [emPatient, setEmPatient] = useState<EmPatient>('established');
  const [emStatus, setEmStatus] = useState<EmStatus>('idle');
  // An Edit with AI change streaming in.
  const [editing, setEditing] = useState(false);
  const preferences = usePreferences();

  const vaultRef = useRef<VisitVault | null>(null);
  const recorderRef = useRef<VisitRecorder | null>(null);
  const blobsRef = useRef<Blob[]>([]);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const startedRef = useRef(0);
  const runningSinceRef = useRef(0);
  const banked = useRef(0);
  const partsRef = useRef<string[]>([]);
  // The visit already open on this page. Saving a new visit puts its id in the URL, which needn't load it again.
  const openVisitRef = useRef<string | null>(null);
  // The newest saved visit, so changes made while something else is saving build on it.
  const latestRef = useRef<Visit | null>(null);

  const vault = useCallback(async () => {
    vaultRef.current ??= await openVisitVault();
    return vaultRef.current;
  }, []);

  // An earlier visit, opened from the dashboard.
  useEffect(() => {
    if (!openId || openVisitRef.current === openId) return;
    let cancelled = false;
    const load = async () => {
      const found = await (await vault()).get(openId);
      if (cancelled) return;
      if (!found) {
        router.replace(SCRIBE_HOME);
        return;
      }
      openVisitRef.current = found.id;
      latestRef.current = found;
      setVisit(found);
      setTitle(found.title);
      setTranscript(found.transcript);
      setClinicianNotes(found.clinicianNotes);
      setFormat(found.templateId ? { kind: 'template', id: found.templateId } : { kind: 'style', style: found.noteStyle });
      setSections(found.sections);
      setCodes(found.codes ?? []);
      setPatient(found.patient ?? '');
      setPrevisit(found.previsit ?? '');
      setEm(found.em);
      setEmPatient(found.emPatient ?? 'established');
      setElapsed(found.durationMs);
      setStage(found.sections.length ? 'done' : 'review');
      setTab(found.sections.length ? 'note' : 'transcript');
      setLoaded(true);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [openId, router, vault]);

  // Earlier visits on this device, to find a returning patient's notes.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const list = await (await vault()).list();
      if (!cancelled) setSummaries(list);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [vault]);

  useEffect(() => {
    const load = async () => {
      try {
        setUsage(await getUsage());
      } catch {
        setUsage(null);
      }
    };
    void load();
  }, []);

  // The clock while recording.
  useEffect(() => {
    if (stage !== 'recording') return;
    const tick = window.setInterval(() => setElapsed(banked.current + elapsedSince(runningSinceRef.current)), CLOCK_TICK_MS);
    return () => window.clearInterval(tick);
  }, [stage]);

  // Leaving mid-visit loses what hasn't been transcribed yet, so the browser asks first.
  useEffect(() => {
    if (stage !== 'recording' && stage !== 'paused' && stage !== 'finishing' && stage !== 'writing') return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [stage]);

  const save = useCallback(
    async (changes: Partial<Visit>) => {
      const base: Visit = latestRef.current ?? visit ?? {
        id: crypto.randomUUID(),
        title: title.trim() || `Visit at ${timeLabel(startedRef.current || Date.now())}`,
        createdAt: startedRef.current || Date.now(),
        updatedAt: Date.now(),
        durationMs: elapsed,
        specialty,
        noteStyle,
        transcript,
        clinicianNotes,
        sections,
        patient: patient.trim() || undefined,
        previsit: previsit.trim() || undefined,
      };
      const next = { ...base, ...changes, updatedAt: Date.now() };
      openVisitRef.current = next.id;
      latestRef.current = next;
      setVisit(next);
      await (await vault()).save(next);
      if (!openId) router.replace(`/scribe/visit?id=${next.id}`, { scroll: false });
      return next;
    },
    [visit, title, elapsed, specialty, noteStyle, transcript, clinicianNotes, sections, patient, previsit, vault, openId, router],
  );

  // Sends one part, trying a few times. Parts go one after another so the words stay in order.
  const sendPart = useCallback((index: number) => {
    setPendingParts((count) => count + 1);
    const previous = queueRef.current;
    queueRef.current = (async () => {
      await previous;
      const tryOnce = async (attempt: number): Promise<string | null> => {
        try {
          return await transcribeSegment(blobsRef.current[index]);
        } catch {
          if (attempt + 1 >= UPLOAD_TRIES) return null;
          await wait(RETRY_WAIT_MS * (attempt + 1));
          return tryOnce(attempt + 1);
        }
      };
      const text = await tryOnce(0);
      setPendingParts((count) => count - 1);
      if (text === null) {
        setFailedParts((failed) => [...failed, index]);
        return;
      }
      setFailedParts((failed) => failed.filter((item) => item !== index));
      partsRef.current[index] = text;
      setParts([...partsRef.current]);
    })();
  }, []);

  const start = async () => {
    setError('');
    try {
      startedRef.current = Date.now();
      runningSinceRef.current = Date.now();
      banked.current = 0;
      recorderRef.current = await startVisitRecorder({
        onSegment: (audio) => {
          blobsRef.current.push(audio);
          sendPart(blobsRef.current.length - 1);
        },
        onLevel: setLevel,
        computerSound,
      });
      setStage('recording');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The microphone could not start.');
    }
  };

  const pause = () => {
    recorderRef.current?.pause();
    banked.current += elapsedSince(runningSinceRef.current);
    setElapsed(banked.current);
    setLevel(0);
    setStage('paused');
  };

  const resume = () => {
    runningSinceRef.current = Date.now();
    recorderRef.current?.resume();
    setStage('recording');
  };

  const finish = async () => {
    if (stage === 'recording') banked.current += elapsedSince(runningSinceRef.current);
    const duration = banked.current;
    setElapsed(duration);
    setStage('finishing');
    await recorderRef.current?.stop();
    recorderRef.current = null;
    setLevel(0);
    await queueRef.current;
    const words = joinedParts();
    setTranscript(words);
    await save({ transcript: words, durationMs: duration });
    setStage('review');
  };

  // The transcript so far, from every part that came back, in recording order.
  const joinedParts = () => partsRef.current.filter(Boolean).join(' ').trim();

  const retryFailed = async () => {
    const failed = failedParts;
    setFailedParts([]);
    failed.forEach((index) => sendPart(index));
    await queueRef.current;
    const words = joinedParts();
    setTranscript(words);
    await save({ transcript: words });
  };

  // Keeps a visit that's newer than the one the save() closure knows about.
  const persist = async (next: Visit) => {
    const stamped = { ...next, updatedAt: Date.now() };
    latestRef.current = stamped;
    setVisit(stamped);
    await (await vault()).save(stamped);
    return stamped;
  };

  const suggest = async (from: Visit) => {
    setCodesStatus('loading');
    try {
      const found = await suggestCodes({ note: noteAsText(from.sections), specialty });
      setCodes(found);
      setCodesStatus('idle');
      await persist({ ...(latestRef.current ?? from), codes: found });
    } catch {
      setCodesStatus('failed');
    }
  };

  const suggestLevel = async (from: Visit, kind: EmPatient) => {
    setEmStatus('loading');
    try {
      const found = await suggestEm({ note: noteAsText(from.sections), specialty, patient: kind });
      setEm(found);
      setEmStatus('idle');
      await persist({ ...(latestRef.current ?? from), em: found, emPatient: kind });
    } catch {
      setEmStatus('failed');
    }
  };

  const changeEmPatient = (kind: EmPatient) => {
    setEmPatient(kind);
    if (latestRef.current) void suggestLevel(latestRef.current, kind);
  };

  const changeDocuments = (next: SavedDocument[]) => {
    if (latestRef.current) void persist({ ...latestRef.current, documents: next });
  };

  const changeCodes = (next: IcdCode[]) => {
    setCodes(next);
    if (latestRef.current) void persist({ ...latestRef.current, codes: next });
  };

  const write = async () => {
    setError('');
    if (!transcript.trim()) {
      setError('The transcript is empty. Record the visit or type what happened, then write the note.');
      return;
    }
    const templateFields = { templateId: template?.id, templateName: template?.name };
    const visitFields = { patient: patient.trim() || undefined, previsit: previsit.trim() || undefined };
    const saved = await save({ transcript, clinicianNotes, noteStyle, ...templateFields, ...visitFields });
    setDraft('');
    setStage('writing');
    setTab('note');
    let text = '';
    try {
      const result = await writeNote(
        {
          transcript: transcript.slice(-MAX_TRANSCRIPT_CHARS),
          noteStyle,
          specialty,
          clinicianNotes,
          ...(template ? { template: { name: template.name, sections: template.sections } } : {}),
          ...(preferences.length ? { preferences: [...preferences] } : {}),
          ...(previsit.trim() ? { background: previsit.trim().slice(0, MAX_BACKGROUND_CHARS) } : {}),
        },
        (piece) => {
          text += piece;
          setDraft(text);
        },
      );
      const finished = parseNote(text);
      setSections(finished);
      setCodes([]);
      setEm(undefined);
      const written = await persist({ ...saved, sections: finished, firstDraft: finished, noteStyle, ...templateFields, codes: [], em: undefined });
      setUsage((current) => (current ? { ...current, used: result.used } : current));
      setStage('done');
      // A new note gets fresh code and visit level suggestions.
      void suggest(written);
      // A patient seen here before is established; a named patient with no earlier notes is new.
      const returning = earlierVisits(summaries, patient, written.id).length > 0;
      const kind: EmPatient = returning || !patient.trim() ? emPatient : 'new';
      setEmPatient(kind);
      void suggestLevel(written, kind);
    } catch (caught) {
      setError(messageFor(caught));
      setStage(sections.length ? 'done' : 'review');
    }
  };

  const copy = async (label: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(label);
    window.setTimeout(() => setCopied(''), COPIED_MS);
  };

  const editedWithAi = (next: NoteSection[]) => {
    setSections(next);
    setDraft('');
    if (latestRef.current) void persist({ ...latestRef.current, sections: next });
  };

  const editSection = (index: number, body: string) => {
    setSections((current) => current.map((section, at) => (at === index ? { ...section, body } : section)));
  };

  const exportVisit = (): ExportVisit | null =>
    visit ? { title: visit.title, createdAt: visit.createdAt, specialty, sections, codes, noteName: styleName } : null;

  const copyStep = async () => {
    if (step === null || !sections[step]) return;
    await navigator.clipboard.writeText(formatSection(sections[step], ehr.format));
    setStep(step + 1);
  };

  const copyFormatted = async () => {
    await copyRich(noteHtml(sections, codes, ehr.format), formatNote(sections, codes, ehr.format));
    setCopied('rich');
    window.setTimeout(() => setCopied(''), COPIED_MS);
  };

  const downloadPdf = async () => {
    const item = exportVisit();
    if (!item) return;
    const { notesPdf } = await import('@/lib/notePdf');
    downloadFile(exportFileName(item.title, item.createdAt, 'pdf'), (await notesPdf([item], user.name, ehr.format)) as BlobPart, 'application/pdf');
  };

  const downloadText = () => {
    const item = exportVisit();
    if (item) downloadFile(exportFileName(item.title, item.createdAt, 'txt'), visitsText([item], user.name, ehr.format), 'text/plain');
  };

  const typeInstead = () => {
    startedRef.current = Date.now();
    setTab('transcript');
    setStage('review');
  };

  const remove = async () => {
    if (!visit) return;
    if (!window.confirm('Delete this visit and its note from this device? This cannot be undone.')) return;
    await (await vault()).remove(visit.id);
    router.replace(SCRIBE_HOME);
  };

  if (!loaded) return <ShellLoading />;

  // Null on a paid plan, where notes have no limit.
  const left = usage && usage.limit !== null ? Math.max(0, usage.limit - usage.used) : null;
  const liveWords = parts.filter(Boolean).join(' ');
  const streaming = parseNote(draft);
  const hasNote = stage === 'done' && sections.length > 0;
  const idleWriteLabel = sections.length ? 'Write the note again' : 'Write note';
  const writeLabel = stage === 'writing' ? 'Writing' : idleWriteLabel;
  const ehrName = EHR_PRESETS.find((preset) => preset.id === ehr.preset)?.name ?? 'Any EHR';
  const styleName = template?.name ?? `${NOTE_STYLES.find((style) => style.id === noteStyle)?.name ?? 'SOAP'} note`;
  const crumbs = [{ href: SCRIBE_HOME, label: 'Visits', icon: ListChecks }];
  const earlier = earlierVisits(summaries, patient, visit?.id);
  const showEdits = hasNote && !editing && noteChanged(visit?.firstDraft, sections);
  const shell = { user, usage, crumbs };

  if (stage === 'ready') {
    return (
      <AppShell {...shell} title="New visit">
        <PageBody>
          <section className="sc-start">
            <span className="sc-start-icon" aria-hidden="true">
              <Mic />
            </span>
            <div>
              <h2 className="sr-only">Start a visit</h2>
              <p className="sc-lead">Start recording when the visit starts. Libertino writes your {styleName} when you end it.</p>
            </div>
            <p className="sc-info" role="note">
              <ShieldAlert aria-hidden="true" />
              <span>
                <b>Preview.</b> Libertino doesn&apos;t have HIPAA business associate agreements with its AI providers yet. Use practice
                visits or role-plays, and don&apos;t record real patient information.
              </span>
            </p>
            {!canRecordVisits() ? <FormError message="This browser can't record audio. Try Chrome, Edge, Firefox or Safari." /> : null}
            <div className="sc-field">
              <label htmlFor="visit-title">Visit label (optional)</label>
              <input id="visit-title" type="text" maxLength={80} placeholder="Room 4, follow-up" value={title} onChange={(e) => setTitle(e.target.value)} />
              <p className="sc-hint">Use a room or initials. Leave out full names.</p>
            </div>
            <div className="sc-field">
              <label htmlFor="visit-patient">Patient (optional)</label>
              <input
                id="visit-patient"
                type="text"
                maxLength={MAX_PATIENT_CHARS}
                placeholder="Initials or chart number"
                list="known-patients"
                value={patient}
                onChange={(e) => {
                  setPatient(e.target.value);
                  setPrevisit('');
                }}
              />
              <datalist id="known-patients">
                {knownPatients(summaries).map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
              <p className="sc-hint">Links this visit to the patient&apos;s earlier notes on this device.</p>
            </div>
            {earlier.length ? (
              <PrevisitPanel earlier={earlier} specialty={specialty} reason={title} summary={previsit} openVault={vault} onSummary={setPrevisit} />
            ) : null}
            {canRecordComputerSound() ? (
              <label className="sc-check">
                <input type="checkbox" checked={computerSound} onChange={(e) => setComputerSound(e.target.checked)} />
                <span>
                  <Video aria-hidden="true" className="sc-inline-icon" /> Telehealth visit: also record the sound of my video call
                </span>
              </label>
            ) : null}
            <label className="sc-check">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>Everyone in the room knows this visit is being recorded.</span>
            </label>
            <FormError message={error} />
            <div className="sc-actions">
              <button className="sc-btn act sc-big" type="button" onClick={start} disabled={!consent || !canRecordVisits()}>
                <Mic aria-hidden="true" /> Start recording
              </button>
              <button className="sc-btn plain" type="button" onClick={typeInstead}>
                <Keyboard aria-hidden="true" /> Type or paste the visit instead
              </button>
            </div>
          </section>
        </PageBody>
      </AppShell>
    );
  }

  if (stage === 'recording' || stage === 'paused' || stage === 'finishing') {
    return (
      <AppShell {...shell} title={title || 'New visit'}>
        <PageBody>
          <section className="sc-start sc-rec" aria-live="polite">
            <div className="sc-rec-head">
              <span className={`sc-dot ${stage === 'recording' ? 'on' : ''}`} aria-hidden="true" />
              <span>{RECORDING_LABEL[stage]}</span>
            </div>
            <p className="sc-clock">{clock(elapsed)}</p>
            <div className="sc-meter" aria-hidden="true">
              {Array.from({ length: LEVEL_BARS }, (_, bar) => (
                <i key={bar} className={bar < Math.round(level * LEVEL_BARS) ? 'on' : ''} />
              ))}
            </div>
            <div className="sc-actions center">
              {stage === 'recording' ? (
                <button className="sc-btn" type="button" onClick={pause}>
                  <Pause aria-hidden="true" /> Pause
                </button>
              ) : null}
              {stage === 'paused' ? (
                <button className="sc-btn" type="button" onClick={resume}>
                  <Play aria-hidden="true" /> Resume
                </button>
              ) : null}
              <button className="sc-btn act" type="button" onClick={finish} disabled={stage === 'finishing'}>
                <Square aria-hidden="true" /> End visit
              </button>
            </div>
            <div className="sc-live">
              <h3>Transcript</h3>
              <p>{liveWords || 'Words show up here about every 30 seconds.'}</p>
              {pendingParts > 0 ? <p className="sc-fine">Transcribing</p> : null}
              {failedParts.length ? <p className="sc-fine">{failedParts.length} part(s) didn&apos;t go through yet. They&apos;ll retry after the visit.</p> : null}
            </div>
          </section>
        </PageBody>
      </AppShell>
    );
  }

  const tabs: TabItem<VisitTab>[] = [
    { id: 'note', label: 'Note', icon: FileText },
    { id: 'codes', label: 'Codes', icon: Hash, count: codes.length, disabled: !hasNote },
    { id: 'letters', label: 'Letters', icon: Mail, count: visit?.documents?.length ?? 0, disabled: !hasNote },
    { id: 'forms', label: 'PDF forms', icon: FileInput, disabled: !hasNote },
    { id: 'transcript', label: 'Transcript', icon: MessageSquareText },
  ];
  // A tab that needs a note falls back to the note while there's none.
  const openTab = !hasNote && tab !== 'transcript' ? 'note' : tab;
  const writeButton = (
    <button className={`sc-btn wide${sections.length ? '' : ' act'}`} type="button" onClick={write} disabled={stage === 'writing' || pendingParts > 0 || left === 0}>
      <Sparkles aria-hidden="true" /> {writeLabel}
    </button>
  );

  const actions = (
    <>
      {hasNote ? (
        <button className="sc-btn act" type="button" onClick={() => copy('all', formatNote(sections, codes, ehr.format))}>
          {copied === 'all' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied === 'all' ? 'Copied' : 'Copy note'}
        </button>
      ) : null}
      {visit ? <IconButton label="Delete visit" icon={Trash2} tone="danger" onClick={remove} /> : null}
    </>
  );

  return (
    <AppShell {...shell} title={visit?.title || title || 'Visit'} actions={actions}>
      <div className="sc-record">
        <main className="sc-record-main">
          <Tabs label="Visit" tabs={tabs} value={openTab} onChange={setTab} />
          <FormError message={error} />
          {failedParts.length ? (
            <p className="sc-error" role="alert">
              {failedParts.length} part(s) of the recording couldn&apos;t be transcribed.{' '}
              <button className="sc-link" type="button" onClick={retryFailed}>
                Try again
              </button>
            </p>
          ) : null}

          {openTab === 'note' ? (
            <TabPanel id="note">
              {hasNote ? (
                <div className="sc-note-doc">
                  <div className="sc-note-head">
                    <h2>{styleName}</h2>
                    <Link className="sc-badge kind" href="/scribe/settings" title="Change how notes are copied">
                      <MonitorCheck aria-hidden="true" />
                      {ehrName}
                    </Link>
                    <IconButton label="Copy one section at a time" icon={ListOrdered} onClick={() => setStep(0)} />
                    <IconButton
                      label={copied === 'rich' ? 'Copied' : 'Copy with formatting'}
                      icon={copied === 'rich' ? Check : ClipboardType}
                      tone={copied === 'rich' ? 'done' : undefined}
                      onClick={() => void copyFormatted()}
                    />
                    <IconButton label="Download PDF" icon={FileDown} onClick={() => void downloadPdf()} />
                    <IconButton label="Download text file" icon={FileText} onClick={downloadText} />
                  </div>
                  {step !== null ? (
                    <div className="sc-step-bar" role="status">
                      {step < sections.length ? (
                        <>
                          <span className="grow">
                            <b>
                              Section {step + 1} of {sections.length}: {sections[step].title}.
                            </b>{' '}
                            Copy it, then paste it into its box in your EHR.
                          </span>
                          <button className="sc-btn act" type="button" onClick={() => void copyStep()}>
                            <Copy aria-hidden="true" />
                            Copy section
                          </button>
                        </>
                      ) : (
                        <span className="grow">All {sections.length} sections copied.</span>
                      )}
                      <button className="sc-btn plain" type="button" onClick={() => setStep(null)}>
                        {step < sections.length ? 'Stop' : 'Done'}
                      </button>
                    </div>
                  ) : null}
                  {step === null ? (
                    <EditWithAi
                      sections={sections}
                      specialty={specialty}
                      onDraft={setDraft}
                      onDone={editedWithAi}
                      onFail={() => setDraft('')}
                      onBusy={setEditing}
                    />
                  ) : null}
                  {editing
                    ? streaming.map((section, index) => (
                        <div className="sc-sec" key={`${section.title}-${index}`} aria-live="polite" aria-busy="true">
                          <span className="sc-sec-title">{section.title}</span>
                          <p className="sc-stream">{section.body}</p>
                        </div>
                      ))
                    : null}
                  {editing ? null : sections.map((section, index) => (
                    <div className={`sc-sec${step === index ? ' on' : ''}`} key={`${section.title}-${index}`}>
                      <label className="sc-sec-title" htmlFor={`sec-${index}`}>
                        {section.title}
                      </label>
                      <textarea
                        id={`sec-${index}`}
                        value={section.body}
                        rows={Math.max(MIN_SECTION_ROWS, section.body.split('\n').length)}
                        onChange={(e) => editSection(index, e.target.value)}
                        onBlur={() => void save({ sections })}
                      />
                      <IconButton
                        label={`Copy ${section.title}`}
                        icon={copied === `s${index}` ? Check : Copy}
                        tone={copied === `s${index}` ? 'done' : undefined}
                        onClick={() => copy(`s${index}`, formatSection(section, ehr.format))}
                      />
                    </div>
                  ))}
                  {showEdits && visit?.firstDraft ? <LearnFromEdits before={visit.firstDraft} after={sections} specialty={specialty} /> : null}
                </div>
              ) : null}
              {stage === 'writing' ? (
                <div className="sc-note-doc sc-writing" aria-live="polite" aria-busy="true">
                  <div className="sc-note-head">
                    <h2>Writing your {styleName}</h2>
                  </div>
                  {streaming.map((section, index) => (
                    <div className="sc-sec" key={`${section.title}-${index}`}>
                      <span className="sc-sec-title">{section.title}</span>
                      <p className="sc-stream">{section.body}</p>
                    </div>
                  ))}
                </div>
              ) : null}
              {stage === 'review' ? (
                <Empty icon={FileText} title="No note yet" line="Check the transcript and add anything not said out loud, then write the note." />
              ) : null}
            </TabPanel>
          ) : null}

          {openTab === 'codes' && visit ? (
            <TabPanel id="codes">
              <VisitLevel em={em} patient={emPatient} status={emStatus} onPatient={changeEmPatient} onSuggest={() => void suggestLevel(visit, emPatient)} />
              <CodesPanel
                codes={codes}
                status={codesStatus}
                copied={copied === 'codes'}
                onSuggest={() => void suggest(visit)}
                onChange={changeCodes}
                onCopy={() => copy('codes', [emAsText(em), codesAsText(codes)].filter(Boolean).join('\n'))}
              />
            </TabPanel>
          ) : null}

          {openTab === 'letters' && visit ? (
            <TabPanel id="letters">
              <DocumentsPanel note={noteAsText(sections)} specialty={specialty} documents={visit.documents ?? []} onChange={changeDocuments} />
            </TabPanel>
          ) : null}

          {openTab === 'forms' ? (
            <TabPanel id="forms">
              <PdfFormPanel note={noteAsText(sections)} specialty={specialty} />
            </TabPanel>
          ) : null}

          {openTab === 'transcript' ? (
            <TabPanel id="transcript">
              <div className="sc-form">
                <div className="sc-field">
                  <label htmlFor="transcript">Transcript</label>
                  <textarea
                    id="transcript"
                    rows={14}
                    value={transcript}
                    maxLength={MAX_TRANSCRIPT_CHARS}
                    placeholder="Type or paste what was said in the visit."
                    onChange={(e) => setTranscript(e.target.value)}
                    onBlur={() => visit && void save({ transcript })}
                    disabled={stage === 'writing'}
                  />
                </div>
                {previsit ? (
                  <div className="sc-field">
                    <label htmlFor="previsit-note">Before the visit</label>
                    <textarea
                      id="previsit-note"
                      rows={6}
                      value={previsit}
                      maxLength={MAX_BACKGROUND_CHARS}
                      onChange={(e) => setPrevisit(e.target.value)}
                      onBlur={() => visit && void save({ previsit: previsit.trim() || undefined })}
                      disabled={stage === 'writing'}
                    />
                  </div>
                ) : null}
                <div className="sc-field">
                  <label htmlFor="clinician-notes">Your notes (optional)</label>
                  <textarea
                    id="clinician-notes"
                    value={clinicianNotes}
                    maxLength={MAX_CLINICIAN_NOTES_CHARS}
                    rows={4}
                    placeholder="Vitals, exam findings, anything not said out loud."
                    onChange={(e) => setClinicianNotes(e.target.value)}
                    onBlur={() => visit && void save({ clinicianNotes })}
                    disabled={stage === 'writing'}
                  />
                </div>
              </div>
            </TabPanel>
          ) : null}
        </main>

        <aside className="sc-rail" aria-label="Visit details">
          <Props>
            <Prop icon={CalendarDays} label="Date">
              {visit ? new Date(visit.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Not saved yet'}
            </Prop>
            <Prop icon={Timer} label="Recorded">
              {elapsed ? clock(elapsed) : 'Typed'}
            </Prop>
            <Prop icon={UserRound} label="Patient">
              {patient || <span className="sc-fine">Not set</span>}
            </Prop>
            {previsit ? (
              <Prop icon={History} label="Earlier visits">
                <button className="sc-link-plain" type="button" onClick={() => setTab('transcript')}>
                  Summary ready
                </button>
              </Prop>
            ) : null}
            <Prop icon={Stethoscope} label="Specialty">
              {specialty}
            </Prop>
            <Prop icon={LayoutTemplate} label="Note format" htmlFor="note-style">
              <select
                id="note-style"
                className="sc-input"
                value={formatValue(template ? format : { kind: 'style', style: noteStyle })}
                onChange={(e) => setFormat(formatFrom(e.target.value, defaultStyle))}
                disabled={stage === 'writing'}
              >
                <optgroup label="Built-in styles">
                  {NOTE_STYLES.map((style) => (
                    <option key={style.id} value={formatValue({ kind: 'style', style: style.id })}>
                      {style.name}
                    </option>
                  ))}
                </optgroup>
                {templates.length ? (
                  <optgroup label="Your templates">
                    {templates.map((item) => (
                      <option key={item.id} value={formatValue({ kind: 'template', id: item.id })}>
                        {item.name}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
            </Prop>
            <Prop icon={MonitorCheck} label="EHR format">
              <Link href="/scribe/settings">{ehrName}</Link>
            </Prop>
            <Prop icon={CircleDot} label="Status">
              {sections.length ? <Badge tone="green">Note ready</Badge> : <Badge>No note yet</Badge>}
            </Prop>
            <Prop icon={Gauge} label="Visit level">
              {em ? <span className="sc-code">{em.code}</span> : <span className="sc-fine">None</span>}
            </Prop>
            <Prop icon={Hash} label="Codes">
              {codes.length || <span className="sc-fine">None</span>}
            </Prop>
            <Prop icon={Mail} label="Letters">
              {visit?.documents?.length || <span className="sc-fine">None</span>}
            </Prop>
          </Props>
          <div className="sc-rail-section">
            {writeButton}
            {left === 0 ? (
              <p className="sc-fine">
                You&apos;ve used this month&apos;s {usage?.limit} free notes. <Link href="/scribe/plans">Get unlimited notes with Pro</Link>.
              </p>
            ) : null}
            {pendingParts > 0 ? <p className="sc-fine">Waiting for the last part of the recording</p> : null}
            <Link className="sc-hint" href="/scribe/templates">
              Make or edit templates
            </Link>
          </div>
          {hasNote ? (
            <p className="sc-fine">Check every section before it goes into the chart. Edits save on this device.</p>
          ) : null}
        </aside>
      </div>
    </AppShell>
  );
}
