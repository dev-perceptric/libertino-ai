'use client';
import dynamic from 'next/dynamic';
import './studio.css';

// Reads the address and localStorage, so it never renders on the server.
const StudioView = dynamic(() => import('@/components/studio/StudioView').then((m) => m.StudioView), { ssr: false });

export default function StudioPage() {
  return <StudioView />;
}
