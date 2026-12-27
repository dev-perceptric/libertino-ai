'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { AgeGate } from '@/components/AgeGate';
import { Logo } from '@/components/Logo';
import { useSocial } from '@/hooks/useSocial';
import { useStudio } from '@/hooks/useStudio';
import { useAccount, type Account } from '@/lib/account';
import { CHAT_PATH, SITE_URL, STUDIO_LOGIN } from '@/lib/addresses';
import { Balance } from './Balance';
import { Connect } from './Connect';
import { Gallery } from './Gallery';
import { Social } from './Social';

type SignedIn = Extract<Account, { status: 'signed-in' }>;

function Studio({ account }: { account: SignedIn }) {
  const { studio, gallery, failed, notice, refresh, more, remove, withToken } = useStudio(account.getToken);
  const { social, notice: socialNotice, refresh: refreshSocial } = useSocial(withToken);
  const news = socialNotice ?? notice;
  return (
    <div className="studio">
      <header className="studio-top">
        <a href={SITE_URL} className="lb-home"><Logo /></a>
        <nav aria-label="Account">
          <a href={CHAT_PATH}>Private chat</a>
          <span className="studio-email">{account.email}</span>
          <button type="button" onClick={() => void account.signOut()}>Sign out</button>
        </nav>
      </header>
      <main>
        {news ? <p className="studio-notice" role="status">{news}</p> : null}
        {failed && !studio ? (
          <p className="studio-notice" role="alert">We couldn’t open your studio just now. <button type="button" onClick={() => void refresh()}>Try again</button></p>
        ) : null}
        <div className="studio-start">
          <Balance studio={studio} withToken={withToken} />
          <Connect url={studio?.connectUrl} />
        </div>
        {social?.open ? <Social social={social} onChanged={refreshSocial} withToken={withToken} /> : null}
        <Gallery gallery={gallery} canAdd={Boolean(studio?.open)} onAdded={refresh} onMore={more} onRemove={remove} withToken={withToken} />
      </main>
      <footer className="auth-foot">
        <a href={`${SITE_URL}/privacy`}>Privacy</a>
        <a href={`${SITE_URL}/terms`}>Terms</a>
        <a href={`${SITE_URL}/rules`}>Rules</a>
        <a href="mailto:support@libertino.chat">support@libertino.chat</a>
      </footer>
      <AgeGate />
    </div>
  );
}

export function StudioView() {
  const router = useRouter();
  const account = useAccount();
  useEffect(() => {
    if (account.status === 'signed-out') router.replace(STUDIO_LOGIN);
  }, [account.status, router]);
  // A new person on the same browser starts from an empty page.
  return account.status === 'signed-in' ? <Studio key={account.userId} account={account} /> : null;
}
