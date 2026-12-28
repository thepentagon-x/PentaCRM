import type { Metadata } from 'next';
import { AutomationsPage } from '@/features/automations/automations';

export const metadata: Metadata = { title: 'Automations' };
export default function Page() {
  return <AutomationsPage />;
}
