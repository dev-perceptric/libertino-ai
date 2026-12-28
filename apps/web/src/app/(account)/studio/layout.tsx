'use client';
import dynamic from 'next/dynamic';
import './studio.css';

// Reads the address and localStorage, so neither it nor the pages inside it ever render on the server.
const StudioShell = dynamic(() => import('@/components/studio/StudioShell').then((m) => m.StudioShell), { ssr: false });

export default function StudioLayout({ children }: { children: React.ReactNode }) {
  return <StudioShell>{children}</StudioShell>;
}
