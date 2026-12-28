import type { Metadata } from 'next';
import { Social } from '@/components/studio/Social';

export const metadata: Metadata = { title: 'Social | Libertino' };

export default function Page() {
  return <Social />;
}
