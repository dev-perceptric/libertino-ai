import type { Metadata } from 'next';
import { Connect } from '@/components/studio/Connect';

export const metadata: Metadata = { title: 'Connect your chat | Libertino' };

export default function Page() {
  return <Connect />;
}
