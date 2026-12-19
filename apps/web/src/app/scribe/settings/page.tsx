import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ShellLoading } from '@/components/scribe/AppShell';
import { SettingsScreen } from '@/components/scribe/SettingsScreen';

export const metadata: Metadata = { title: 'Settings' };

export default function Page() {
  return (
    <Suspense fallback={<ShellLoading />}>
      <SettingsScreen />
    </Suspense>
  );
}
