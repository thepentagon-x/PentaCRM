import type { Metadata } from 'next';
import { AutomationPage } from '@/features/automations/automations';

export const metadata: Metadata = { title: 'Automation' };
export default async function Page({ params }: PageProps<'/automations/[id]'>) {
  return <AutomationPage id={(await params).id} />;
}
