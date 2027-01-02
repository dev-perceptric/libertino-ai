'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { AgeGate } from '@/components/AgeGate';
import { Logo } from '@/components/Logo';
import { Pixel } from '@/components/Pixel';
import { StudioContext } from '@/hooks/studioContext';
import { useStudio } from '@/hooks/useStudio';
import { useAccount, type Account } from '@/lib/account';
import { CONNECT_PATH, CREDITS_PATH, SITE_URL, SOCIAL_PATH, loginFor, STUDIO_PATH } from '@/lib/addresses';
import { count } from '@/lib/numbers';
import { openSupportChat, resumeSupportChat } from '@/lib/supportChat';

type SignedIn = Extract<Account, { status: 'signed-in' }>;

const PAGES = [
  { path: STUDIO_PATH, name: 'Gallery', icon: 'picture' },
  { path: SOCIAL_PATH, name: 'Social', icon: 'talk' },
  { path: CREDITS_PATH, name: 'Credits', icon: 'spark' },
  { path: CONNECT_PATH, name: 'Connect', icon: 'clip' },
];

function Studio({ account, children }: { account: SignedIn; children: ReactNode }) {
  const state = useStudio(account.getToken);
  const { studio, failed, notice, refresh } = state;
  const here = usePathname();
  const router = useRouter();
  // Links from older chats still point at the one long page this used to be.
  useEffect(() => {
    if (location.hash === '#social') router.replace(SOCIAL_PATH);
  }, [router]);
  useEffect(resumeSupportChat, []);
  return (
    <div className="studio">
      <header className="studio-top">
        <a href={SITE_URL} className="lb-home"><Logo /></a>
        <nav className="studio-pages" aria-label="Studio">
          {PAGES.map((p) => <Link key={p.path} href={p.path} aria-current={here === p.path ? 'page' : undefined}><Pixel name={p.icon} />{p.name}</Link>)}
        </nav>
        <div className="studio-me">
          {studio ? <Link href={CREDITS_PATH} className="studio-left"><b>{count(studio.credits)}</b> credits</Link> : null}
          <span className="studio-email">{account.email}</span>
          <button type="button" onClick={() => void account.signOut()}>Sign out</button>
        </div>
      </header>
      {notice ? <p className="studio-notice" role="status">{notice}</p> : null}
      {failed && !studio ? (
        <p className="studio-notice" role="alert">We couldn’t open your studio just now. <button type="button" onClick={() => void refresh()}>Try again</button></p>
      ) : null}
      <main><StudioContext value={state}>{children}</StudioContext></main>
      <footer className="auth-foot">
        <a href={`${SITE_URL}/privacy`}>Privacy</a>
        <a href={`${SITE_URL}/terms`}>Terms</a>
        <a href={`${SITE_URL}/rules`}>Rules</a>
        <a href={`${SITE_URL}/support`}>Support</a>
        <button type="button" onClick={() => void openSupportChat()}>Chat with us</button>
      </footer>
      <AgeGate />
    </div>
  );
}

export function StudioShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const account = useAccount();
  const here = usePathname();
  useEffect(() => {
    if (account.status === 'signed-out') router.replace(loginFor(here));
  }, [account.status, here, router]);
  // A new person on the same browser starts from an empty page.
  return account.status === 'signed-in' ? <Studio key={account.userId} account={account}>{children}</Studio> : null;
}
