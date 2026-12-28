import type { Metadata } from 'next';
import { GuidePage } from '@/features/guide/guide-page';

export const metadata: Metadata = { title: 'User guide' };
export default function Page() {
  return <GuidePage />;
}
