'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Pixel } from './Pixel';

const KEY = 'libertino.age_ok';

export function AgeGate() {
  const [ok, setOk] = useState(() => localStorage.getItem(KEY) === '1');
  if (ok) return null;
  const confirm = () => {
    localStorage.setItem(KEY, '1');
    setOk(true);
  };
  return (
    <div className="overlay">
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="age-title">
        <Pixel name="torch" size={36} />
        <h2 id="age-title">Welcome to Libertino</h2>
        <p>Libertino is for adults 18 and over. By continuing you confirm you&apos;re 18+ and agree to the Terms.</p>
        <p><Link href="/terms">Read the Terms</Link></p>
        <button className="btn btn-dark" onClick={confirm} autoFocus>Continue</button>
      </div>
    </div>
  );
}
