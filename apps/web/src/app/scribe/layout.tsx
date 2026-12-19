import type { Metadata, Viewport } from 'next';
import '@fontsource/newsreader/300.css';
import '@fontsource/newsreader/400.css';
import '@fontsource-variable/inter';
import '@fontsource/jetbrains-mono/500.css';
import './scribe.css';

export const metadata: Metadata = {
  title: { default: 'Libertino Scribe', template: '%s · Libertino' },
  description: 'AI notes for every visit.',
  robots: { index: false },
  // On a phone, the scribe can be added to the home screen and opens like an app.
  manifest: '/scribe/manifest.webmanifest',
  appleWebApp: { capable: true, title: 'Libertino', statusBarStyle: 'default' },
  icons: { apple: '/scribe/icon-192.png' },
};

export const viewport: Viewport = { themeColor: '#f6f5f2' };

export default function ScribeLayout({ children }: LayoutProps<'/scribe'>) {
  return <div className="sc">{children}</div>;
}
