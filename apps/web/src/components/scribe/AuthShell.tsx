import Image from 'next/image';
import type { ReactNode } from 'react';
import { ScribeLogo } from './ScribeLogo';

// The frame for sign-up, log-in and the email pages: the form on paper, a calm photo beside it on wide screens.
export function AuthShell({ title, lead, children, foot }: { title: string; lead?: ReactNode; children: ReactNode; foot?: ReactNode }) {
  return (
    <div className="sc-auth">
      <main className="sc-auth-main">
        <header className="sc-auth-top">
          <ScribeLogo />
        </header>
        <div className="sc-auth-body">
          <h1>{title}</h1>
          {lead ? <p className="sc-lead">{lead}</p> : null}
          {children}
        </div>
        {foot ? <footer className="sc-auth-foot">{foot}</footer> : null}
      </main>
      <aside className="sc-auth-side" aria-hidden="true">
        <Image src="/vid/hero2.jpg" alt="" fill sizes="50vw" priority />
        <blockquote>
          <p>Be with your patient. Libertino writes the note.</p>
        </blockquote>
      </aside>
    </div>
  );
}

export function FormError({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p className="sc-error" role="alert">
      {message}
    </p>
  );
}

export function FormNote({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p className="sc-note" role="status">
      {message}
    </p>
  );
}
