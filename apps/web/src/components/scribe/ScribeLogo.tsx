import Link from 'next/link';

export function ScribeLogo({ href = '/' }: { href?: string }) {
  return (
    <Link className="sc-logo" href={href} aria-label="Libertino home">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <path d="M8 3v13a3 3 0 0 0 3 3h8" />
        <circle cx="17" cy="7" r="2.2" />
      </svg>
      libertino
    </Link>
  );
}
