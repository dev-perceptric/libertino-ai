'use client';
import type { SocialInfo } from '@libertino/contracts';
import { useCallback, useEffect, useState } from 'react';
import { getSocial } from '@/lib/socialClient';

// People come back here from two places: the payment page (?plan=1), and a network's sign-in, which Post for Me ends with
// ?isSuccess=true or false.
const PLAN_PARAM = 'plan';
const CONNECTED_PARAM = 'isSuccess';
const PLAN_TRIES = 15;
const PLAN_POLL_MS = 2000;

export const SOCIAL_COPY = {
  waiting: 'Thank you! We’re setting up your plan now.',
  ready: 'Thank you! Your plan is ready, and you can connect your accounts now.',
  pending: 'Your payment is still being confirmed. Your plan will appear here once it clears.',
  connected: 'Your account is connected. You can ask your chat to post to it now.',
  notConnected: 'That account wasn’t connected. Please try again, and allow everything the network asks for. Instagram needs a professional or creator account.',
} as const;

type Return = 'plan' | 'connected' | 'not connected' | null;
const NOTICES = { plan: SOCIAL_COPY.waiting, connected: SOCIAL_COPY.connected, 'not connected': SOCIAL_COPY.notConnected };

const returnedFrom = (search: string): Return => {
  const params = new URLSearchParams(search);
  if (params.has(PLAN_PARAM)) return 'plan';
  if (!params.has(CONNECTED_PARAM)) return null;
  return params.get(CONNECTED_PARAM) === 'true' ? 'connected' : 'not connected';
};
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const useSocial = (withToken: <T>(run: (token: string) => Promise<T>) => Promise<T | null>) => {
  const [social, setSocial] = useState<SocialInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [back] = useState(() => returnedFrom(location.search));
  const [notice, setNotice] = useState<string | null>(back && NOTICES[back]);

  const refresh = useCallback(async () => {
    const info = await withToken(getSocial);
    if (info) setSocial(info);
    setFailed(!info);
    return info;
  }, [withToken]);

  useEffect(() => {
    let live = true;
    if (back) history.replaceState(null, '', location.pathname);
    const follow = async () => {
      let info = await refresh();
      if (back !== 'plan') return;
      for (let tries = 0; live && !info?.plan && tries < PLAN_TRIES; tries++) {
        await pause(PLAN_POLL_MS);
        info = live ? await refresh() : null;
      }
      if (live) setNotice(info?.plan ? SOCIAL_COPY.ready : SOCIAL_COPY.pending);
    };
    void follow();
    return () => {
      live = false;
    };
  }, [back, refresh]);

  return { social, failed, notice, refresh };
};
