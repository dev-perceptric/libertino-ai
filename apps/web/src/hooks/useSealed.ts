import type { SealedStatus } from '@libertino/contracts';
import { useEffect, useState } from 'react';
import { sealedStatus } from '@/lib/seal';

const RETRY_MS = 3000;

// Whether chats are sealed right now. Null until the gateway answers, and the message box stays off until then: it
// keeps asking and never assumes.
export const useSealed = (): SealedStatus | null => {
  const [status, setStatus] = useState<SealedStatus | null>(null);
  useEffect(() => {
    let timer: number | undefined;
    let live = true;
    const ask = async () => {
      try {
        const answer = await sealedStatus();
        if (live) setStatus(answer);
      } catch {
        if (live) timer = window.setTimeout(() => void ask(), RETRY_MS);
      }
    };
    void ask();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, []);
  return status;
};
