'use client';
import { SignIn } from '@clerk/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { FAKE_AUTH, useAccount } from '@/lib/account';

const SEMIBOLD = 600;
const PILL = '999px';

// Clerk's sign-in box, restyled to sit on the page like the rest of Libertino: no card, no second title.
const clerkLook = {
  variables: {
    colorPrimary: '#22252B',
    colorPrimaryForeground: '#FBFAF7',
    colorForeground: '#22252B',
    colorMutedForeground: '#5A5D64',
    colorBackground: 'transparent',
    colorInput: '#FBFAF7',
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
    footer: { background: 'transparent', boxShadow: 'none' },
    socialButtonsBlockButton: { height: '48px', borderRadius: PILL, background: '#FBFAF7', fontWeight: SEMIBOLD },
    formFieldInput: { minHeight: '48px', paddingBlock: '12px', borderRadius: PILL, paddingInline: '18px' },
    formButtonPrimary: { height: '48px', borderRadius: PILL, fontWeight: SEMIBOLD, boxShadow: 'none', backgroundImage: 'none', '&::after': { display: 'none' } },
  },
};

export default function LoginPage() {
  const router = useRouter();
  const account = useAccount();

  useEffect(() => {
    if (account.status === 'signed-in') router.replace('/');
  }, [account.status, router]);

  return (
    <div className="auth">
      <header className="auth-top">
        <Link href="/" className="lb-wordmark">Libertino</Link>
      </header>
      <main className="auth-main">
        <h1 className="auth-title">Sign in to Libertino</h1>
        <p className="auth-lede">Private AI chat for adults. Your chats stay on your device.</p>
        <div className="auth-form">
          {FAKE_AUTH ? <p>Test sign-in is on.</p> : <SignIn routing="hash" fallbackRedirectUrl="/" signUpFallbackRedirectUrl="/" appearance={clerkLook} />}
        </div>
      </main>
      <footer className="auth-foot">
        We keep your account, your plan and daily message counts. <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link>
      </footer>
    </div>
  );
}
