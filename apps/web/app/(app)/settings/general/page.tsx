import type { Metadata } from 'next';
import { GeneralPage } from '@/features/settings/general';

export const metadata: Metadata = { title: 'General settings' };
export default function Page() {
  return <GeneralPage />;
}
