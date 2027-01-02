import type { Metadata } from 'next';
import Link from 'next/link';
import Script from 'next/script';
import { Logo } from '@/components/Logo';
import { Markdown } from '@/lib/markdown';
import { readLegal } from '@/lib/legal';

export const metadata: Metadata = { title: 'Support · Libertino' };

export default async function Page() {
  const source = await readLegal('support');
  return (
    <main className="page">
      <Link href="/" className="lb-home"><Logo /></Link>
      <Markdown source={source} />
      <Script src="/chat.js" />
    </main>
  );
}
