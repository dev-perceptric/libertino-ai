import type { Metadata } from 'next';
import '@fontsource/newsreader/300.css';
import '@fontsource/newsreader/400.css';
import '@fontsource/inter-tight/400.css';
import '@fontsource/inter-tight/500.css';
import '@fontsource/inter-tight/600.css';
import './scribe.css';

export const metadata: Metadata = {
  title: { default: 'Libertino Scribe', template: '%s · Libertino' },
  description: 'AI notes for every visit.',
  robots: { index: false },
};

export default function ScribeLayout({ children }: LayoutProps<'/scribe'>) {
  return <div className="sc">{children}</div>;
}
