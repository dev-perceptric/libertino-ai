import { AccountProvider } from '@/lib/account';

// Only sign-in and the chat need to know who is here. The legal pages and /move never load Clerk.
export default function AccountLayout({ children }: { children: React.ReactNode }) {
  return <AccountProvider>{children}</AccountProvider>;
}
