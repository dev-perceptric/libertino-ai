'use client';
import { ClerkProvider, useAuth, useUser } from '@clerk/react';
import { useState, type ReactNode } from 'react';

// Who is logged in. Clerk handles the login itself (email code or Google); the app only needs these fields.
export type Account =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | {
      status: 'signed-in';
      userId: string;
      email: string;
      // A fresh Clerk session token for the gateway. Clerk tokens live about a minute, so ask before each request.
      getToken: () => Promise<string | null>;
      signOut: () => Promise<void>;
    };

// Browser tests run without Clerk: they set this flag and put an account in localStorage. Production builds
// never set it, so this branch is removed from the bundle.
export const FAKE_AUTH = process.env.NEXT_PUBLIC_E2E_FAKE_AUTH === '1';
export const FAKE_ACCOUNT_KEY = 'libertino.e2e-account';

type FakeAccount = { userId: string; email: string; token: string };

// Undefined while the page renders on the server, where there is no localStorage.
const readFakeAccount = (): FakeAccount | null | undefined => {
  if (typeof window === 'undefined') return undefined;
  const raw = localStorage.getItem(FAKE_ACCOUNT_KEY);
  return raw ? (JSON.parse(raw) as FakeAccount) : null;
};

const useFakeAccount = (): Account => {
  const [fake, setFake] = useState(readFakeAccount);
  if (fake === undefined) return { status: 'loading' };
  if (!fake) return { status: 'signed-out' };
  return {
    status: 'signed-in',
    userId: fake.userId,
    email: fake.email,
    getToken: async () => fake.token,
    signOut: async () => {
      localStorage.removeItem(FAKE_ACCOUNT_KEY);
      setFake(null);
    },
  };
};

const useClerkAccount = (): Account => {
  const { isLoaded, isSignedIn, userId, getToken, signOut } = useAuth();
  const { user } = useUser();
  if (!isLoaded) return { status: 'loading' };
  if (!isSignedIn || !userId) return { status: 'signed-out' };
  return {
    status: 'signed-in',
    userId,
    email: user?.primaryEmailAddress?.emailAddress ?? '',
    getToken: () => getToken(),
    signOut: () => signOut(),
  };
};

export const useAccount: () => Account = FAKE_AUTH ? useFakeAccount : useClerkAccount;

export function AccountProvider({ children }: { children: ReactNode }) {
  if (FAKE_AUTH) return children;
  return <ClerkProvider publishableKey={process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? ''}>{children}</ClerkProvider>;
}
