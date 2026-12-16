import type { Metadata } from 'next';
import Link from 'next/link';
import { Markdown } from '@/lib/markdown';
import { readLegal } from '@/lib/legal';

export const metadata: Metadata = { title: 'Content rules · Libertino' };

export default async function Page() {
  const source = await readLegal('rules');
  return (
    <main className="page">
      <Link href="/" className="lb-wordmark">Libertino</Link>
      <Markdown source={source} />
    </main>
  );
}
