import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ForgotForm } from '@/components/scribe/ForgotForm';

export const metadata: Metadata = { title: 'Reset your password' };

export default function Page() {
  return (
    <Suspense fallback={<div className="sc-loading">Loading…</div>}>
      <ForgotForm />
    </Suspense>
  );
}
