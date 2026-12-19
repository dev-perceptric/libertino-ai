import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ResetForm } from '@/components/scribe/ResetForm';

export const metadata: Metadata = { title: 'Pick a new password' };

export default function Page() {
  return (
    <Suspense fallback={<div className="sc-loading">Loading…</div>}>
      <ResetForm />
    </Suspense>
  );
}
