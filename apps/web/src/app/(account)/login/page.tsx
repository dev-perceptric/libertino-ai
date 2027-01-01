'use client';
import { SignIn } from '@clerk/react';
import { useRouter } from 'next/navigation';
import { useEffect, useSyncExternalStore } from 'react';
import { Logo } from '@/components/Logo';
import { Pixel } from '@/components/Pixel';
import { FAKE_AUTH, useAccount } from '@/lib/account';
import { afterLogin, CHAT_PATH, SITE_URL } from '@/lib/addresses';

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
    // Apple's login is on for the iPhone app. On the web it needs its own Apple keys first, and without them it only shows an error.
    socialButtonsBlockButton__apple: { display: 'none' },
    socialButtonsIconButton__apple: { display: 'none' },
    socialButtonsBlockButton__google: { gridColumn: '1 / -1' },
    formFieldInput: { boxShadow: EDGE, minHeight: '48px', paddingBlock: '12px', borderRadius: ROUND, paddingInline: '18px' },
    formButtonPrimary: { height: '48px', borderRadius: ROUND, fontWeight: SEMIBOLD, boxShadow: 'none', backgroundImage: 'none', '&::after': { display: 'none' } },
  },
};

const never = () => () => {};
// Undefined while the page renders on the server, where the address isn't known yet.
const useAddress = (): URLSearchParams | undefined => {
  const search = useSyncExternalStore(never, () => location.search, () => undefined);
  return search === undefined ? undefined : new URLSearchParams(search);
};

export default function LoginPage() {
  const router = useRouter();
  const account = useAccount();
  const address = useAddress();
  const next = afterLogin(address?.get('to'));
  const toStudio = next !== CHAT_PATH;
  // ChatGPT, Claude and other apps send people here to sign in, and Clerk's box takes them back.
  const goingBack = address?.has('redirect_url') ?? true;

  useEffect(() => {
    if (account.status === 'signed-in' && !goingBack) router.replace(next);
  }, [account.status, router, next, goingBack]);

  return (
    <div className="auth">
      <aside className="auth-brand">
        {/* eslint-disable-next-line @next/next/no-img-element -- already the size it is shown at */}
        <img src="/img/drive.webp" alt="A rooster driving a red convertible along the coast at sunset" width={1056} height={984} />
        <span className="auth-blocks" aria-hidden><i /><i /><i /><Pixel name="rooster" size={BIRD_SIZE} /></span>
      </aside>
      <div className="auth-side">
        <header className="auth-top">
          <a href={SITE_URL} className="lb-home"><Logo /></a>
        </header>
        <main className="auth-main">
          <h1 className="auth-title">It’s good to see you</h1>
          <p className="auth-lead">{toStudio || (address && goingBack) ? 'Sign in or create an account to make pictures, videos, voices and songs.' : 'Sign in or create an account to start a conversation. Your chats will stay on this device.'}</p>
          <div className="auth-form">
            {FAKE_AUTH ? <p>Test sign-in is on.</p> : <SignIn routing="hash" fallbackRedirectUrl={next} signUpFallbackRedirectUrl={next} appearance={clerkLook} />}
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
