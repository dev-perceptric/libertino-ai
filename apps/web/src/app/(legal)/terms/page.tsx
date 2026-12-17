import type { Metadata } from 'next';
import Link from 'next/link';
import { Logo } from '@/components/Logo';
import { Markdown } from '@/lib/markdown';
import { readLegal } from '@/lib/legal';

export const metadata: Metadata = { title: 'Terms of service · Libertino' };

export default async function Page() {
  const source = await readLegal('terms');
  return (
    <main className="page">
      <Link href="/" className="lb-home"><Logo /></Link>
      <Markdown source={source} />
    </main>
  );
}
