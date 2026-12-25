'use client';
import { Menu, PanelLeft, Sparkles, SquarePen } from 'lucide-react';
import { QuotaBanner, type QuotaState } from './QuotaBanner';

type Props = {
  title: string;
  quota: QuotaState;
  busy: boolean;
  onShowSidebar: () => void;
  onOpenDrawer: () => void;
  onNew: () => void;
  isPro: boolean;
  onPro: () => void;
};

export function TopBar({ title, quota, busy, onShowSidebar, onOpenDrawer, onNew, isPro, onPro }: Props) {
  return (
    <header className="topbar">
      <div className="topbar-start">
        <button type="button" className="icon-btn only-phone" aria-label="Open chats" onClick={onOpenDrawer}>
          <Menu size={20} aria-hidden />
        </button>
        <button type="button" className="icon-btn topbar-nav only-desktop" aria-label="Show sidebar" onClick={onShowSidebar}>
          <PanelLeft size={20} aria-hidden />
        </button>
        <span className="topbar-title">{title}</span>
      </div>
      <div className="topbar-end">
        <QuotaBanner quota={quota} />
        {isPro ? null : (
          <button type="button" className="btn-pro" onClick={onPro}>
            <Sparkles size={16} aria-hidden />
            Get Pro
          </button>
        )}
        <button type="button" className="icon-btn icon-btn-round topbar-nav" aria-label="New chat" onClick={onNew} disabled={busy}>
          <SquarePen size={18} aria-hidden />
        </button>
      </div>
    </header>
  );
}
