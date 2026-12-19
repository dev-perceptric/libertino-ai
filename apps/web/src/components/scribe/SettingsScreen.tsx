'use client';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { AlignLeft, AtSign, Check, DatabaseBackup, GraduationCap, Plus, X, Download, FileText, Hash, Heading, List, MonitorCheck, Stethoscope, Type, Upload, UserRound, Settings } from 'lucide-react';
import { MAX_PREFERENCE_CHARS, MAX_PREFERENCES, NOTE_STYLES, SPECIALTIES } from '@libertino/contracts';
import { cleanPreference, savePreferences, usePreferences, withPreferences } from '@/lib/notePreferences';
import { errorMessage, scribeAuth, type ScribeUser } from '@/lib/scribeAuth';
import { EHR_PRESETS, downloadFile, formatNote, isEhrPreset, presetFormat, type Bullet, type EhrFormat, type HeadingStyle, type Spacing } from '@/lib/ehrExport';
import { saveEhrSettings, useEhrSettings } from '@/lib/ehrSettings';
import { allVisits, makeBackup, readBackup, restoreVisits } from '@/lib/visitBackup';
import { openVisitVault } from '@/lib/visitVault';
import { AppShell, PageBody, ShellLoading } from './AppShell';
import { FormError } from './AuthShell';
import { useScribeUser } from './useScribeUser';
import { CardHead, IconButton, Prop, Props } from './ui';

export function SettingsScreen() {
  const { user, refetch } = useScribeUser({ needsOnboarding: true });
  if (!user) return <ShellLoading />;
  return <SettingsForm user={user} onSaved={refetch} />;
}

// The clinician's name, specialty and note style, laid out as one property list.
function SettingsForm({ user, onSaved }: { user: ScribeUser; onSaved: () => void }) {
  const [name, setName] = useState(user.name);
  const [specialty, setSpecialty] = useState(String(user.specialty ?? ''));
  const [noteStyle, setNoteStyle] = useState(String(user.noteStyle ?? ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setSaved(false);
    if (!name.trim()) {
      setError('Add your name.');
      return;
    }
    setBusy(true);
    const { error: failed } = await scribeAuth.updateUser({ name: name.trim(), specialty, noteStyle });
    setBusy(false);
    if (failed) {
      setError(errorMessage(failed));
      return;
    }
    setSaved(true);
    onSaved();
  };

  const style = NOTE_STYLES.find((item) => item.id === noteStyle);

  return (
    <AppShell user={user} title="Settings" icon={Settings}>
      <PageBody narrow>
        <form className="sc-card sc-form" onSubmit={submit}>
          <CardHead icon={UserRound} title="You and your notes" />
          <Props>
            <Prop icon={UserRound} label="Name" htmlFor="settings-name">
              <input id="settings-name" className="sc-input" type="text" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
            </Prop>
            <Prop icon={AtSign} label="Email">
              <span className="sc-input-static">{user.email}</span>
            </Prop>
            <Prop icon={Stethoscope} label="Specialty" htmlFor="settings-specialty">
              <select id="settings-specialty" className="sc-input" value={specialty} onChange={(event) => setSpecialty(event.target.value)}>
                {SPECIALTIES.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </Prop>
            <Prop icon={FileText} label="Note style" htmlFor="settings-style">
              <select id="settings-style" className="sc-input" value={noteStyle} onChange={(event) => setNoteStyle(event.target.value)}>
                {NOTE_STYLES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </Prop>
          </Props>
          {style ? <p className="sc-fine">{style.hint}</p> : null}
          <FormError message={error} />
          {saved ? (
            <p className="sc-note" role="status">
              <Check aria-hidden="true" />
              Saved.
            </p>
          ) : null}
          <div className="sc-actions">
            <button className="sc-btn act" type="submit" disabled={busy}>
              <Check aria-hidden="true" />
              {busy ? 'Saving' : 'Save'}
            </button>
          </div>
        </form>
        <PreferencesCard />
        <EhrCard />
        <BackupCard />
      </PageBody>
    </AppShell>
  );
}

const SAMPLE = [
  { title: 'Subjective', body: '4-year-old with a sore throat for 3 days \u2014 worse at night.' },
  { title: 'Plan', body: '- Fluids and rest\n- Recheck if fever lasts past 3 days' },
];
const SAMPLE_CODES = [{ code: 'J02.9', description: 'Acute pharyngitis, unspecified' }];

const HEADING_NAMES: Record<HeadingStyle, string> = { caps: 'CAPITALS', colon: 'Title with a colon', plain: 'Title' };
const SPACING_NAMES: Record<Spacing, string> = { blank: 'Blank line between sections', tight: 'No blank line' };

// How notes are copied and exported: an EHR preset, its options and a preview. Saves as soon as it changes.
function EhrCard() {
  const ehr = useEhrSettings();
  const setFormat = (changes: Partial<EhrFormat>) => saveEhrSettings({ ...ehr, format: { ...ehr.format, ...changes } });
  const setPreset = (value: string) => {
    if (isEhrPreset(value)) saveEhrSettings({ preset: value, format: presetFormat(value) });
  };

  return (
    <section className="sc-card sc-form" aria-labelledby="ehr-title">
      <CardHead icon={MonitorCheck} title="EHR copy and export" id="ehr-title" />
      <Props>
        <Prop icon={MonitorCheck} label="Your EHR" htmlFor="ehr-preset">
          <select id="ehr-preset" className="sc-input" value={ehr.preset} onChange={(event) => setPreset(event.target.value)}>
            {EHR_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.name}
              </option>
            ))}
          </select>
        </Prop>
        <Prop icon={Heading} label="Headings" htmlFor="ehr-heading">
          <select id="ehr-heading" className="sc-input" value={ehr.format.heading} onChange={(event) => setFormat({ heading: event.target.value as HeadingStyle })}>
            {(Object.keys(HEADING_NAMES) as HeadingStyle[]).map((key) => (
              <option key={key} value={key}>
                {HEADING_NAMES[key]}
              </option>
            ))}
          </select>
        </Prop>
        <Prop icon={AlignLeft} label="Spacing" htmlFor="ehr-spacing">
          <select id="ehr-spacing" className="sc-input" value={ehr.format.spacing} onChange={(event) => setFormat({ spacing: event.target.value as Spacing })}>
            {(Object.keys(SPACING_NAMES) as Spacing[]).map((key) => (
              <option key={key} value={key}>
                {SPACING_NAMES[key]}
              </option>
            ))}
          </select>
        </Prop>
        <Prop icon={List} label="Bullets" htmlFor="ehr-bullet">
          <select id="ehr-bullet" className="sc-input" value={ehr.format.bullet} onChange={(event) => setFormat({ bullet: event.target.value as Bullet })}>
            <option value="-">- Dash</option>
            <option value="*">* Star</option>
          </select>
        </Prop>
        <Prop icon={Type} label="Characters">
          <label className="sc-switch-row">
            <input type="checkbox" checked={ehr.format.plain} onChange={(event) => setFormat({ plain: event.target.checked })} />
            Plain characters only
          </label>
        </Prop>
        <Prop icon={Hash} label="Codes">
          <label className="sc-switch-row">
            <input type="checkbox" checked={ehr.format.includeCodes} onChange={(event) => setFormat({ includeCodes: event.target.checked })} />
            Add ICD-10 codes after the note
          </label>
        </Prop>
      </Props>
      <div className="sc-field">
        <span className="sc-rail-label">Preview</span>
        <pre className="sc-preview-box" aria-label="Preview">
          {formatNote(SAMPLE, SAMPLE_CODES, ehr.format)}
        </pre>
      </div>
    </section>
  );
}

type RestoreResult = { kind: 'done'; restored: number; skipped: number } | { kind: 'error'; message: string } | null;

const restoreLine = (restored: number, skipped: number) => {
  const visits = restored === 1 ? 'visit' : 'visits';
  const skippedLine = skipped ? ` ${skipped} couldn't be read and were skipped.` : '';
  return `Restored ${restored} ${visits}.${skippedLine}`;
};

// A backup file of every visit on this device, and restoring one. Visits live only in this browser.
// The clinician's standing preferences, sent with every note. Edit with AI and Learn from my edits add to it too.
function PreferencesCard() {
  const preferences = usePreferences();
  const [text, setText] = useState('');
  const full = preferences.length >= MAX_PREFERENCES;

  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!cleanPreference(text) || full) return;
    savePreferences(withPreferences(preferences, [text]));
    setText('');
  };

  return (
    <section className="sc-card sc-form" aria-labelledby="prefs-title">
      <CardHead icon={GraduationCap} title="Note preferences" id="prefs-title" />
      <p className="sc-fine">How you like every note written. Libertino follows these each time.</p>
      {preferences.length ? (
        <ul className="sc-learn-list" aria-label="Your note preferences">
          {preferences.map((item) => (
            <li key={item}>
              <span className="grow">{item}</span>
              <IconButton label={`Remove: ${item}`} icon={X} tone="danger" onClick={() => savePreferences(preferences.filter((have) => have !== item))} />
            </li>
          ))}
        </ul>
      ) : null}
      <form className="sc-inline-form" onSubmit={add}>
        <label className="sr-only" htmlFor="new-preference">
          New preference
        </label>
        <input
          id="new-preference"
          className="sc-input"
          type="text"
          maxLength={MAX_PREFERENCE_CHARS}
          placeholder="Write the plan as a numbered list"
          value={text}
          onChange={(event) => setText(event.target.value)}
          disabled={full}
        />
        <button className="sc-btn" type="submit" disabled={full || !text.trim()}>
          <Plus aria-hidden="true" /> Add
        </button>
      </form>
    </section>
  );
}

function BackupCard() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RestoreResult>(null);

  const backUp = async () => {
    setBusy(true);
    try {
      const visits = await allVisits(await openVisitVault());
      downloadFile(`libertino-visits-${new Date().toISOString().slice(0, 'yyyy-mm-dd'.length)}.json`, makeBackup(visits), 'application/json');
    } finally {
      setBusy(false);
    }
  };

  const restore = async (event: ChangeEvent<HTMLInputElement>) => {
    const picker = event.currentTarget;
    const file = picker.files?.[0];
    picker.value = '';
    if (!file) return;
    setBusy(true);
    setResult(null);
    try {
      const read = readBackup(await file.text());
      if ('error' in read) {
        setResult({ kind: 'error', message: "That file isn't a Libertino visit backup." });
        return;
      }
      const restored = await restoreVisits(await openVisitVault(), read.visits);
      setResult({ kind: 'done', restored, skipped: read.skipped });
    } catch {
      setResult({ kind: 'error', message: "Couldn't restore that backup. Try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="sc-card sc-form" aria-labelledby="backup-title">
      <CardHead icon={DatabaseBackup} title="Visits on this device" id="backup-title" />
      <p className="sc-fine">Visits are kept only in this browser. A backup file holds every visit and its note, so store it somewhere safe.</p>
      <div className="sc-actions">
        <button className="sc-btn" type="button" onClick={() => void backUp()} disabled={busy}>
          <Download aria-hidden="true" />
          Download a backup
        </button>
        <label className="sc-btn sc-file">
          <Upload aria-hidden="true" />
          Restore from a backup
          <input type="file" accept="application/json,.json" onChange={(event) => void restore(event)} disabled={busy} />
        </label>
      </div>
      {result?.kind === 'error' ? <FormError message={result.message} /> : null}
      {result?.kind === 'done' ? (
        <p className="sc-note" role="status">
          <Check aria-hidden="true" />
          {restoreLine(result.restored, result.skipped)}
        </p>
      ) : null}
    </section>
  );
}
