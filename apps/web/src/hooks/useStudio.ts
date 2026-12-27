'use client';
import type { Creation, StudioInfo } from '@libertino/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getCreations, getStudio, REMOVE_FAILED, removeCreation } from '@/lib/studioClient';

// After paying, people come back with ?paid=1. The credits can land a few seconds later, so look again for half a minute.
const PAID_PARAM = 'paid';
const PAID_TRIES = 15;
const PAID_POLL_MS = 2000;
// While something is being made in a chat, the gallery looks again this often.
const WORKING_POLL_MS = 5000;

export const PAID_COPY = {
  waiting: 'Thank you! We’re adding your credits now.',
  added: 'Thank you! Your credits are ready to use.',
  look: 'Thank you! Your balance is below. If your payment isn’t in it yet, it will be as soon as it clears.',
  pending: 'Your payment is still being confirmed. Your credits will appear here once it clears, and crypto can take a while.',
} as const;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Gallery = { creations: Creation[]; next: string | null };

export const useStudio = (getToken: () => Promise<string | null>) => {
  const [studio, setStudio] = useState<StudioInfo | null>(null);
  const [gallery, setGallery] = useState<Gallery | null>(null);
  const [failed, setFailed] = useState(false);
  const [paid] = useState(() => new URLSearchParams(location.search).has(PAID_PARAM));
  const [notice, setNotice] = useState<string | null>(paid ? PAID_COPY.waiting : null);
  const latest = useRef(getToken);
  useEffect(() => {
    latest.current = getToken;
  });
  const withToken = useCallback(async <T,>(run: (token: string) => Promise<T>): Promise<T | null> => {
    const token = await latest.current();
    return token ? run(token) : null;
  }, []);

  // The newest page again, keeping the older ones people opened.
  const refresh = useCallback(async () => {
    const [info, page] = await Promise.all([withToken(getStudio), withToken((t) => getCreations(t))]);
    if (info) setStudio(info);
    if (page) {
      setGallery((old) => {
        const last = page.creations.at(-1);
        const older = old && last ? old.creations.slice(old.creations.findIndex((c) => c.id === last.id) + 1) : [];
        const known = old && older.length > 0 && old.creations.some((c) => c.id === last?.id);
        return known ? { creations: [...page.creations, ...older], next: old.next } : page;
      });
    }
    setFailed(!info || !page);
    return info;
  }, [withToken]);

  useEffect(() => {
    let live = true;
    if (paid) history.replaceState(null, '', location.pathname);
    const follow = async () => {
      const first = await refresh();
      if (!paid) return;
      for (let tries = 0; live && tries < PAID_TRIES; tries++) {
        await pause(PAID_POLL_MS);
        const info = live ? await refresh() : null;
        if (info && first && info.credits > first.credits) return setNotice(PAID_COPY.added);
      }
      // The credits may have been there from the first look, so only say "pending" when there are none.
      if (live) setNotice(first && first.credits > 0 ? PAID_COPY.look : PAID_COPY.pending);
    };
    void follow();
    return () => {
      live = false;
    };
  }, [paid, refresh]);

  const working = gallery?.creations.some((c) => c.status === 'working') ?? false;
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void refresh(), WORKING_POLL_MS);
    return () => clearInterval(timer);
  }, [working, refresh]);

  const more = async () => {
    const before = gallery?.next;
    const page = before ? await withToken((t) => getCreations(t, before)) : null;
    if (page) setGallery((old) => ({ creations: [...(old?.creations ?? []), ...page.creations], next: page.next }));
  };

  // Answers with what went wrong, or null once it's gone.
  const remove = async (id: string): Promise<string | null> => {
    let problem: string | null = REMOVE_FAILED;
    await withToken(async (t) => { problem = await removeCreation(id, t); });
    if (!problem) setGallery((old) => old && { ...old, creations: old.creations.filter((c) => c.id !== id) });
    return problem;
  };

  return { studio, gallery, failed, notice, refresh, more, remove, withToken };
};
