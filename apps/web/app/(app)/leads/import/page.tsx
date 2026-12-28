import type { Metadata } from 'next';
import { ImportPage } from '@/features/imports/imports';

export const metadata: Metadata = { title: 'Import leads' };
export default function Page() {
  return <ImportPage />;
}
