'use client';
import { useId, useState } from 'react';
import { MIN_PASSWORD_LENGTH } from '@libertino/contracts';

export function PasswordField({
  label = 'Password',
  autoComplete,
  value,
  onChange,
  hint,
}: {
  label?: string;
  autoComplete: 'new-password' | 'current-password';
  value: string;
  onChange: (value: string) => void;
  hint?: string;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className="sc-field">
      <label htmlFor={id}>{label}</label>
      <div className="sc-pass">
        <input
          id={id}
          type={shown ? 'text' : 'password'}
          autoComplete={autoComplete}
          required
          minLength={autoComplete === 'new-password' ? MIN_PASSWORD_LENGTH : undefined}
          maxLength={128}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-describedby={hint ? `${id}-hint` : undefined}
        />
        <button type="button" onClick={() => setShown(!shown)} aria-pressed={shown}>
          {shown ? 'Hide' : 'Show'}
        </button>
      </div>
      {hint ? (
        <p className="sc-hint" id={`${id}-hint`}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}
