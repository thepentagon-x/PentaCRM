import type { Metadata } from 'next';
import { InboxPage } from '@/features/email/email';

export const metadata: Metadata = { title: 'Email' };
export default function Page() {
  return <InboxPage />;
}
