import { ClerkProvider, useAuth, useUser } from '@clerk/expo';
import { tokenCache } from '@clerk/expo/token-cache';
import { createContext, use, type ReactNode } from 'react';

// Who is logged in. Clerk handles the login; the app only needs these fields.
export type Account =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; userId: string; email: string; getToken: () => Promise<string | null>; signOut: () => Promise<void>; deleteLogin: () => Promise<void> };

// Set only with the stand-in studio, which costs nothing and has no Clerk.
const FAKE_TOKEN = process.env.EXPO_PUBLIC_FAKE_TOKEN;
const CLERK_KEY = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '';
export const HAS_LOGIN = !FAKE_TOKEN && CLERK_KEY !== '';

const AccountContext = createContext<Account>({ status: 'signed-out' });
export const useAccount = (): Account => use(AccountContext);

const FAKE: Account = { status: 'signed-in', userId: 'standin', email: 'you@example.com', getToken: async () => FAKE_TOKEN ?? null, signOut: async () => {}, deleteLogin: async () => {} };

function ClerkAccount({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, userId, getToken, signOut } = useAuth();
  const { user } = useUser();
  const account: Account = !isLoaded ? { status: 'loading' }
    : !isSignedIn || !userId ? { status: 'signed-out' }
      : { status: 'signed-in', userId, email: user?.primaryEmailAddress?.emailAddress ?? '', getToken: () => getToken(), signOut: () => signOut(), deleteLogin: async () => { await user?.delete(); } };
  return <AccountContext value={account}>{children}</AccountContext>;
}

export function AccountProvider({ children }: { children: ReactNode }) {
  if (FAKE_TOKEN) return <AccountContext value={FAKE}>{children}</AccountContext>;
  if (!CLERK_KEY) return children;
  return <ClerkProvider publishableKey={CLERK_KEY} tokenCache={tokenCache}><ClerkAccount>{children}</ClerkAccount></ClerkProvider>;
}
