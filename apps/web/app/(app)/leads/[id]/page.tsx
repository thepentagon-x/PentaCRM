import type { Metadata } from 'next';
import { LeadDetail } from '@/features/leads/lead-detail';

export const metadata: Metadata = { title: 'Lead' };
export default async function Page({ params }: PageProps<'/leads/[id]'>) {
  return <LeadDetail id={(await params).id} />;
}
