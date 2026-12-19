'use client';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { NOTE_STYLES, SPECIALTIES } from '@libertino/contracts';
import { FormError } from './AuthShell';
import { ScribeLogo } from './ScribeLogo';
import { useScribeUser } from './useScribeUser';
import { errorMessage, pickedPlan, scribeAuth, SCRIBE_HOME, type ScribeUser } from '@/lib/scribeAuth';

export function Welcome() {
  const { user } = useScribeUser({ needsOnboarding: false });
  if (!user) return <div className="sc-loading">Loading…</div>;
  return <WelcomeForm user={user} />;
}

function WelcomeForm({ user }: { user: ScribeUser }) {
  const router = useRouter();
  // Coming back to change settings starts from what was saved.
  const [specialty, setSpecialty] = useState(String(user.specialty ?? ''));
  const [noteStyle, setNoteStyle] = useState(String(user.noteStyle ?? ''));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const firstName = user.name.split(' ')[0];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (!specialty || !noteStyle) {
      setError('Pick a specialty and a note style to continue.');
      return;
    }
    setBusy(true);
    const { error: failed } = await scribeAuth.updateUser({ specialty, noteStyle });
    setBusy(false);
    if (failed) {
      setError(errorMessage(failed));
      return;
    }
    // Someone who picked a paid plan on the homepage goes on to pay for it.
    const plan = pickedPlan();
    router.push(plan === 'free' ? SCRIBE_HOME : `/scribe/plans?plan=${plan}`);
  };

  return (
    <div className="sc-onb">
      <div className="sc-onb-top">
        <ScribeLogo href={SCRIBE_HOME} />
        <span className="sc-steps">Account set up</span>
      </div>
      <h1>Welcome, {firstName}.</h1>
      <p className="sc-lead">Two quick questions so your notes come out the way you write them. You can change these later.</p>
      <form onSubmit={submit}>
        <fieldset>
          <legend className="sc-legend">What&apos;s your specialty?</legend>
          <div className="sc-chips" style={{ marginTop: 14 }}>
            {SPECIALTIES.map((item) => (
              <label className="sc-chip" key={item}>
                <input type="radio" name="specialty" value={item} checked={specialty === item} onChange={() => setSpecialty(item)} />
                <span>{item}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="sc-legend">How should your notes look?</legend>
          <div className="sc-choices" style={{ marginTop: 14 }}>
            {NOTE_STYLES.map((style) => (
              <label className="sc-choice" key={style.id}>
                <input type="radio" name="noteStyle" value={style.id} checked={noteStyle === style.id} onChange={() => setNoteStyle(style.id)} />
                <span>
                  <b>{style.name}</b>
                  <small>{style.hint}</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div style={{ marginTop: 24 }}>
          <FormError message={error} />
        </div>
        <div className="sc-onb-actions">
          <button className="sc-btn act" type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Continue'}
          </button>
        </div>
      </form>
    </div>
  );
}
