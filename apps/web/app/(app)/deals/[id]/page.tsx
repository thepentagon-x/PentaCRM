import type { Metadata } from 'next';
import { DealDetail } from '@/features/deals/deals';

export const metadata: Metadata = { title: 'Deal' };
export default async function Page({ params }: PageProps<'/deals/[id]'>) {
  return <DealDetail id={(await params).id} />;
}
