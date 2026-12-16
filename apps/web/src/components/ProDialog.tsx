'use client';
import { useEffect, useRef } from 'react';

export function ProDialog({ onClose }: { onClose: () => void }) {
  const closeBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="pro-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="pro-title">Libertino Pro</h2>
        <ul className="pro-list">
          <li>The Smart model: deeper thinking, longer replies</li>
          <li>More messages every day</li>
          <li>The same privacy: chats stay on your device</li>
        </ul>
        <p>Pro opens soon. You&apos;ll be able to upgrade from this menu.</p>
        <button ref={closeBtn} type="button" className="btn btn-dark" onClick={onClose}>Got it</button>
      </div>
    </div>
  );
}
