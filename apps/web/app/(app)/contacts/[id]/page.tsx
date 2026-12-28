import type { Metadata } from 'next';
import { ContactDetail } from '@/features/crm/contacts';

export const metadata: Metadata = { title: 'Contact' };
export default async function Page({ params }: PageProps<'/contacts/[id]'>) {
  return <ContactDetail id={(await params).id} />;
}
