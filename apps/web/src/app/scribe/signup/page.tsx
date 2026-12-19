import { Suspense } from 'react';
import type { Metadata } from 'next';
import { SignupForm } from '@/components/scribe/SignupForm';

export const metadata: Metadata = { title: 'Start free' };

export default function Page() {
  return (
    <Suspense fallback={<div className="sc-loading">Loading…</div>}>
      <SignupForm />
    </Suspense>
  );
}
