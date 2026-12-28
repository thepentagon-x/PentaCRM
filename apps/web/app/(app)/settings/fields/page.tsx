import type { Metadata } from 'next';
import { CustomFieldsPage } from '@/features/settings/pipelines';

export const metadata: Metadata = { title: 'Custom fields' };
export default function Page() {
  return <CustomFieldsPage />;
}
