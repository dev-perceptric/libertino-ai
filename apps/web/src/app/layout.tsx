import type { Metadata } from 'next';
import '@fontsource/hanken-grotesk/400.css';
import '@fontsource/hanken-grotesk/500.css';
import '@fontsource/hanken-grotesk/600.css';
import '@fontsource/hanken-grotesk/700.css';
import './globals.css';
import './app.css';
import { AccountProvider } from '@/lib/account';

export const metadata: Metadata = {
  title: 'Libertino',
  description: 'A private, open-minded AI chat for adults. Your chats stay on your device.',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en">
      <body>
        <AccountProvider>{children}</AccountProvider>
      </body>
    </html>
  );
}
