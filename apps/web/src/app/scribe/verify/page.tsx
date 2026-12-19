import { Suspense } from 'react';
import type { Metadata } from 'next';
import { VerifyNotice } from '@/components/scribe/VerifyNotice';

export const metadata: Metadata = { title: 'Check your email' };

export default function Page() {
  return (
    <Suspense fallback={<div className="sc-loading">Loading…</div>}>
      <VerifyNotice />
    </Suspense>
  );
}
