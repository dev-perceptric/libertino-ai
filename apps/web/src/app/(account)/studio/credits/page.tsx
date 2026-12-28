import type { Metadata } from 'next';
import { Credits } from '@/components/studio/Credits';

export const metadata: Metadata = { title: 'Credits | Libertino' };

export default function Page() {
  return <Credits />;
}
