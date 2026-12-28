import type { Metadata } from 'next';
import { OrganizationDetail } from '@/features/crm/contacts';

export const metadata: Metadata = { title: 'Organization' };
export default async function Page({ params }: PageProps<'/organizations/[id]'>) {
  return <OrganizationDetail id={(await params).id} />;
}
