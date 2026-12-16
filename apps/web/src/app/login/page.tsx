'use client';
import { SignIn } from '@clerk/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { FAKE_AUTH, useAccount } from '@/lib/account';

const CHAT_PATH = '/chat/agent';
const SEMIBOLD = 600;
const PILL = '999px';
const EDGE = '0 0 0 1px rgba(34, 37, 43, 0.2)';

// Clerk's sign-in box, restyled to sit on the page like the rest of Libertino: no card, no second title.
const clerkLook = {
  variables: {
    colorPrimary: '#22252B',
    colorPrimaryForeground: '#FBFAF7',
    colorForeground: '#22252B',
    colorMutedForeground: '#5A5D64',
    colorBackground: 'transparent',
    colorInput: '#FFFFFF',
    colorInputForeground: '#22252B',
    colorBorder: 'rgba(34, 37, 43, 0.28)',
    colorDanger: '#B23A2E',
    colorRing: '#263F6E',
    fontFamily: '"Hanken Grotesk", system-ui, sans-serif',
    fontFamilyButtons: '"Hanken Grotesk", system-ui, sans-serif',
    fontSize: '16px',
    borderRadius: '12px',
  },
  elements: {
    rootBox: { width: '100%' },
    cardBox: { width: '100%', boxShadow: 'none', border: '0', background: 'transparent' },
    card: { boxShadow: 'none', border: '0', background: 'transparent', padding: '4px', gap: '24px' },
    header: { display: 'none' },
    footer: { background: 'transparent', boxShadow: 'none', opacity: 0.7 },
    dividerLine: { background: 'rgba(34, 37, 43, 0.12)' },
    socialButtonsBlockButton: { height: '48px', borderRadius: PILL, background: '#FFFFFF', boxShadow: EDGE, color: '#22252B', fontWeight: SEMIBOLD },
    formFieldInput: { boxShadow: EDGE, minHeight: '48px', paddingBlock: '12px', borderRadius: PILL, paddingInline: '18px' },
    formButtonPrimary: { height: '48px', borderRadius: PILL, fontWeight: SEMIBOLD, boxShadow: 'none', backgroundImage: 'none', '&::after': { display: 'none' } },
  },
};

export default function LoginPage() {
  const router = useRouter();
  const account = useAccount();

  useEffect(() => {
    if (account.status === 'signed-in') router.replace(CHAT_PATH);
  }, [account.status, router]);

  return (
    <div className="auth">
      <aside className="auth-brand" aria-hidden>
        <span className="auth-brand-mark">Libertino</span>
      </aside>
      <div className="auth-side">
        <header className="auth-top">
          <Link href="/" className="lb-wordmark">Libertino</Link>
        </header>
        <main className="auth-main">
          <h1 className="auth-title">Sign in</h1>
          <div className="auth-form">
            {FAKE_AUTH ? <p>Test sign-in is on.</p> : <SignIn routing="hash" fallbackRedirectUrl={CHAT_PATH} signUpFallbackRedirectUrl={CHAT_PATH} appearance={clerkLook} />}
          </div>
        </main>
        <footer className="auth-foot">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
        </footer>
      </div>
    </div>
  );
}
