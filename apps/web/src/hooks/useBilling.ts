'use client';
import type { BillingInfo } from '@libertino/contracts';
import { useEffect, useRef, useState } from 'react';
import { getBilling } from '@/lib/billingClient';

// After paying, the payment page sends people back to the chat with ?pro=welcome. The webhook that turns Pro on can
// land a few seconds later, so check the plan again for about half a minute.
const WELCOME_PARAM = 'pro';
const WELCOME_VALUE = 'welcome';
const WELCOME_POLL_MS = 2000;
const WELCOME_TRIES = 15;

export const WELCOME_COPY = {
  waiting: 'Payment received. Turning on Pro…',
  on: 'Pro is on. Every model is open to you now.',
  pending: 'Your payment is still being confirmed. Pro turns on by itself once it clears. Crypto can take a while.',
} as const;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Reads the plan once per account, and follows a fresh payment until Pro is on.
export const useBilling = (userId: string, getToken: () => Promise<string | null>, onWelcome: (text: string) => void) => {
  const [billing, setBilling] = useState<BillingInfo | null>(null);
  // Read once: the effect below takes the flag off the address, and may run twice in development.
  const [welcome] = useState(() => new URLSearchParams(location.search).get(WELCOME_PARAM) === WELCOME_VALUE);
  const latest = useRef({ getToken, onWelcome });
  useEffect(() => {
    latest.current = { getToken, onWelcome };
  });

  useEffect(() => {
    let live = true;
    if (welcome) {
      history.replaceState(null, '', location.pathname);
      latest.current.onWelcome(WELCOME_COPY.waiting);
    }
    const read = async () => {
      const token = await latest.current.getToken();
      return token ? getBilling(token) : null;
    };
    const follow = async (triesLeft: number): Promise<void> => {
      const info = await read();
      if (!live) return;
      setBilling(info);
      if (!welcome) return;
      if (info?.plan === 'pro') return latest.current.onWelcome(WELCOME_COPY.on);
      if (triesLeft <= 0) return latest.current.onWelcome(WELCOME_COPY.pending);
      await pause(WELCOME_POLL_MS);
      if (live) await follow(triesLeft - 1);
    };
    void follow(WELCOME_TRIES);
    return () => {
      live = false;
    };
  }, [userId, welcome]);

  return billing;
};
