'use client';
import { useRef } from 'react';
import { usePopover } from '@/hooks/usePopover';
import { SITE_URL, STUDIO_PATH } from '@/lib/addresses';
import { Pixel } from './Pixel';

export type AccountActions = {
  email: string;
  isPro: boolean;
  busy: boolean;
  onPro: () => void;
  onExport: () => void;
  onImport: (file: File) => void;
  onWipe: () => void;
  onSignOut: () => void;
};

export function AccountMenu({ email, isPro, busy, onPro, onExport, onImport, onWipe, onSignOut }: AccountActions) {
  const { open: menuOpen, setOpen: setMenuOpen, toggle: toggleMenu, ref: menuRef } = usePopover<HTMLDivElement>();
  const fileInput = useRef<HTMLInputElement>(null);
  const run = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };
  const pickFile = () => {
    setMenuOpen(false);
    fileInput.current?.click();
  };
  return (
    <div ref={menuRef}>
      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) onImport(file);
        }}
      />
      {menuOpen ? (
        <div className="menu account-menu" role="menu" aria-label="Account">
          <button type="button" role="menuitem" className="menu-item" data-tone="pro" onClick={run(onPro)}>
            <Pixel name="spark" />
            {isPro ? 'Your Pro plan' : 'Get Pro'}
          </button>
          <a role="menuitem" className="menu-item" href={STUDIO_PATH}>
            <Pixel name="picture" />
            Your studio
          </a>
          <button type="button" role="menuitem" className="menu-item" onClick={run(onExport)}>
            <Pixel name="download" />
            Export chats to a file
          </button>
          <button type="button" role="menuitem" className="menu-item" disabled={busy} onClick={pickFile}>
            <Pixel name="out" />
            Import chats
          </button>
          <button type="button" role="menuitem" className="menu-item" data-tone="danger" disabled={busy} onClick={run(onWipe)}>
            <Pixel name="trash" />
            Delete all chats on this device
          </button>
          <div className="menu-sep" />
          <div className="menu-links">
            <a href={`${SITE_URL}/privacy`}>Privacy</a>
            <a href={`${SITE_URL}/terms`}>Terms</a>
            <a href={`${SITE_URL}/rules`}>Rules</a>
            <a href={`${SITE_URL}/support`}>Support</a>
          </div>
          <button type="button" role="menuitem" className="menu-item" onClick={run(onSignOut)}>
            <Pixel name="leave" />
            Sign out
          </button>
        </div>
      ) : null}
      <button type="button" className="side-row account-btn" aria-haspopup="menu" aria-expanded={menuOpen} aria-label="Account menu" onClick={toggleMenu}>
        <span className="avatar" aria-hidden>{(email[0] ?? '?').toUpperCase()}</span>
        <span className="account-text">
          <span className="account-email">{email}</span>
          <span className="account-sub">{isPro ? 'Pro plan' : 'Free plan'}</span>
        </span>
        <Pixel name="more" />
      </button>
    </div>
  );
}
