import type { Metadata } from 'next';
import { FormsPage } from '@/features/forms/forms';

export const metadata: Metadata = { title: 'Lead forms' };
export default function Page() {
  return <FormsPage />;
}
