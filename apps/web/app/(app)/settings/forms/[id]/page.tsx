import type { Metadata } from 'next';
import { FormBuilderPage } from '@/features/forms/forms';

export const metadata: Metadata = { title: 'Lead form' };
export default async function Page({ params }: PageProps<'/settings/forms/[id]'>) {
  return <FormBuilderPage id={(await params).id} />;
}
