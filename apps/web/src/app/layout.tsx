import type { Metadata } from 'next';
import '@fontsource-variable/inter/opsz.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import './globals.css';
import './app.css';

export const metadata: Metadata = {
  title: 'Libertino',
  description: 'Make pictures, videos, voices and songs from the AI chat you already use.',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="en">
      <body>
        {children}
      </body>
    </html>
  );
}
