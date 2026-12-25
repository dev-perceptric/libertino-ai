'use client';
import { useEffect, useState } from 'react';

const SHOW_COPIED_MS = 1500;

// Copies text and reports `copied` for a moment so the button can show a check.
export const useCopy = () => {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), SHOW_COPIED_MS);
    return () => clearTimeout(t);
  }, [copied]);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return { copied, copy };
};
