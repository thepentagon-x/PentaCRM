import type { Metadata } from 'next';
import { ConversionsPage } from '@/features/conversions/conversions-page';

export const metadata: Metadata = { title: 'Conversion uploads' };
export default function Page() {
  return <ConversionsPage />;
}
