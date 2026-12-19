'use client';
import { useState, type FormEvent } from 'react';
import { AtSign, Check, FileText, Stethoscope, UserRound, Settings } from 'lucide-react';
import { NOTE_STYLES, SPECIALTIES } from '@libertino/contracts';
import { errorMessage, scribeAuth, type ScribeUser } from '@/lib/scribeAuth';
import { AppShell, PageBody, ShellLoading } from './AppShell';
import { FormError } from './AuthShell';
import { useScribeUser } from './useScribeUser';
import { CardHead, Prop, Props } from './ui';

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
      </PageBody>
    </AppShell>
  );
}
