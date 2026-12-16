'use client';
import { SignIn } from '@clerk/react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { FAKE_AUTH, useAccount } from '@/lib/account';

const NOTE_GAP_PX = 32;

export default function LoginPage() {
  const router = useRouter();
  const account = useAccount();

  useEffect(() => {
    if (account.status === 'signed-in') router.replace('/');
  }, [account.status, router]);

  return (
    <main className="page">
      <Link href="/" className="lb-wordmark">Libertino</Link>
      <h1>Sign in</h1>
      {FAKE_AUTH ? <p>Test sign-in is on.</p> : <SignIn routing="hash" fallbackRedirectUrl="/" signUpFallbackRedirectUrl="/" />}
      <p className="quota" style={{ marginTop: NOTE_GAP_PX }}>
        We store your account, your plan and daily message counts. Your chats stay on your device. <Link href="/privacy">Privacy</Link>
      </p>
    </main>
  );
}
