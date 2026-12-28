import type { Metadata } from 'next';
import { DuplicatesPage } from '@/features/imports/imports';

export const metadata: Metadata = { title: 'Possible duplicates' };
export default function Page() {
  return <DuplicatesPage />;
}
