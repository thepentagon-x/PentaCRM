import type { Metadata } from 'next';
import { DealsPage } from '@/features/deals/deals';

export const metadata: Metadata = { title: 'Deals' };
export default function Page() {
  return <DealsPage />;
}
