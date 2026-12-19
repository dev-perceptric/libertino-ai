import { Suspense } from 'react';
import type { Metadata } from 'next';
import { LoginForm } from '@/components/scribe/LoginForm';

export const metadata: Metadata = { title: 'Log in' };

export default function Page() {
  return (
    <Suspense fallback={<div className="sc-loading">Loading…</div>}>
      <LoginForm />
    </Suspense>
  );
}
