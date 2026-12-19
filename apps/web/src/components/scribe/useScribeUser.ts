'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { isOnboarded, scribeAuth, SCRIBE_LOGIN, SCRIBE_WELCOME, type ScribeUser } from '@/lib/scribeAuth';

// The signed-in scribe user. Sends people without a session to log in, and people who haven't picked a
// specialty and note style to onboarding (unless they're already there).
export const useScribeUser = (options: { needsOnboarding: boolean }): { user: ScribeUser | null; refetch: () => void } => {
  const router = useRouter();
  const { data, isPending, refetch } = scribeAuth.useSession();
  const user = data?.user ?? null;

  const ready = Boolean(user) && (!options.needsOnboarding || (user !== null && isOnboarded(user)));
  const settled = !isPending && ready;

  useEffect(() => {
    if (isPending || settled) return;
    // A missing session or missing setup can be a stale copy kept from before the person logged in. Ask the
    // gateway once more before sending them anywhere.
    let cancelled = false;
    const recheck = async () => {
      const { data: fresh } = await scribeAuth.getSession({ query: { disableCookieCache: true } });
      if (cancelled) return;
      if (!fresh?.user) router.replace(SCRIBE_LOGIN);
      else if (options.needsOnboarding && !isOnboarded(fresh.user)) router.replace(SCRIBE_WELCOME);
      else refetch();
    };
    void recheck();
    return () => {
      cancelled = true;
    };
  }, [isPending, settled, options.needsOnboarding, router, refetch]);

  return { user: ready ? user : null, refetch };
};
