'use client';
import { useEffect, useState } from 'react';
import { sealedClient } from '@/lib/seal';
import { Pixel } from './Pixel';

type State = 'checking' | 'sealed' | 'failed';

const LABEL: Record<State, string> = { checking: 'Checking the seal…', sealed: 'Sealed', failed: 'Not verified' };
const TITLE: Record<State, string> = {
  checking: "Checking proof of the AI's hardware",
  sealed: "Your browser checked the AI's sealed hardware. Only it can open your messages: not Libertino, not the host.",
  failed: "Your browser couldn't confirm the AI's hardware is sealed. Messages won't be sent until it can.",
};

// Verifies the hardware when the chat opens, so the first message doesn't wait for it.
export function SealBadge() {
  const [state, setState] = useState<State>('checking');
  useEffect(() => {
    let live = true;
    sealedClient().then(
      () => live && setState('sealed'),
      () => live && setState('failed'),
    );
    return () => {
      live = false;
    };
  }, []);
    return (
    <span className="seal-badge" data-state={state} title={TITLE[state]} role="status">
      <Pixel name={state === 'failed' ? 'warn' : 'lock'} size={12} />
      {LABEL[state]}
    </span>
  );
}
