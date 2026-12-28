import type { Metadata } from 'next';
import { ThreadPage } from '@/features/email/email';

export const metadata: Metadata = { title: 'Email' };
export default async function Page({ params }: PageProps<'/email/[id]'>) {
  return <ThreadPage id={(await params).id} />;
}
