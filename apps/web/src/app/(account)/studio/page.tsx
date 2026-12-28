import type { Metadata } from 'next';
import { Gallery } from '@/components/studio/Gallery';

export const metadata: Metadata = { title: 'Gallery | Libertino' };

export default function Page() {
  return <Gallery />;
}
