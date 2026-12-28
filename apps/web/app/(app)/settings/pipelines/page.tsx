import type { Metadata } from 'next';
import { PipelinesPage } from '@/features/settings/pipelines';

export const metadata: Metadata = { title: 'Pipelines' };
export default function Page() {
  return <PipelinesPage />;
}
