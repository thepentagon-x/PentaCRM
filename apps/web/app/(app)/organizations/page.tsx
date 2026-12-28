import type { Metadata } from 'next';
import { OrganizationsPage } from '@/features/crm/contacts';

export const metadata: Metadata = { title: 'Organizations' };
export default function Page() {
  return <OrganizationsPage />;
}
