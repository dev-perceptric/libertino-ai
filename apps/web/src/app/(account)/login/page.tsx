'use client';
import { SignIn } from '@clerk/react';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Logo } from '@/components/Logo';
import { Pixel } from '@/components/Pixel';
import { FAKE_AUTH, useAccount } from '@/lib/account';
import { CHAT_PATH, SITE_URL } from '@/lib/addresses';

const SEMIBOLD = 600;
const ROUND = '6px';
const EDGE = '0 0 0 1px #cfcbbf';
const BIRD_SIZE = 48;

// Clerk's sign-in box, restyled to sit on the page like the rest of Libertino: no card, no second title.
const clerkLook = {
  variables: {
    colorPrimary: '#17161c',
    colorPrimaryForeground: '#ffffff',
    colorForeground: '#17161c',
    colorMutedForeground: '#6c6a73',
    colorBackground: 'transparent',
    colorInput: '#FFFFFF',
    colorInputForeground: '#17161c',
    colorBorder: '#cfcbbf',
    colorDanger: '#d4221c',
    colorRing: '#1f4fd8',
    fontFamily: '"Inter Variable", system-ui, sans-serif',
    fontFamilyButtons: '"Inter Variable", system-ui, sans-serif',
    fontSize: '16px',
    borderRadius: ROUND,
  },
  elements: {
    rootBox: { width: '100%' },
    cardBox: { width: '100%', boxShadow: 'none', border: '0', background: 'transparent' },
    card: { boxShadow: 'none', border: '0', background: 'transparent', padding: '4px', gap: '24px' },
    header: { display: 'none' },
    footer: { background: 'transparent', boxShadow: 'none', opacity: 0.7 },
    dividerLine: { background: '#e2dfd5' },
    socialButtonsBlockButton: { height: '48px', borderRadius: ROUND, background: '#FFFFFF', boxShadow: EDGE, color: '#17161c', fontWeight: SEMIBOLD },
    formFieldInput: { boxShadow: EDGE, minHeight: '48px', paddingBlock: '12px', borderRadius: ROUND, paddingInline: '18px' },
    formButtonPrimary: { height: '48px', borderRadius: ROUND, fontWeight: SEMIBOLD, boxShadow: 'none', backgroundImage: 'none', '&::after': { display: 'none' } },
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
      <aside className="auth-brand">
        {/* eslint-disable-next-line @next/next/no-img-element -- already the size it is shown at */}
        <img src="/img/people/wilde-velvet.webp" alt="Oscar Wilde in a velvet jacket, resting his head on his hand" width={1100} height={1028} />
        <p>Oscar Wilde, by Napoleon Sarony, New York, 1882</p>
        <span className="auth-blocks" aria-hidden><i /><i /><i /><Pixel name="rooster" size={BIRD_SIZE} /></span>
      </aside>
      <div className="auth-side">
        <header className="auth-top">
          <a href={SITE_URL} className="lb-home"><Logo /></a>
        </header>
        <main className="auth-main">
          <h1 className="auth-title">It’s good to see you</h1>
          <p className="auth-lead">Sign in or create an account to start a conversation. Your chats will stay on this device.</p>
          <div className="auth-form">
            {FAKE_AUTH ? <p>Test sign-in is on.</p> : <SignIn routing="hash" fallbackRedirectUrl={CHAT_PATH} signUpFallbackRedirectUrl={CHAT_PATH} appearance={clerkLook} />}
          </div>
        </main>
        <footer className="auth-foot">
          <a href={`${SITE_URL}/privacy`}>Privacy</a>
          <a href={`${SITE_URL}/terms`}>Terms</a>
        </footer>
      </div>
    </div>
  );
}
