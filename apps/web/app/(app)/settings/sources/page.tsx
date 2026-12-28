import type { Metadata } from 'next';
import { SourcesPage } from '@/features/settings/pipelines';

export const metadata: Metadata = { title: 'Sources and campaigns' };
export default function Page() {
  return <SourcesPage />;
}
