import type { Metadata } from 'next';
import { ConnectorPage } from '@/features/settings/integrations';

export const metadata: Metadata = { title: 'Integration' };
export default async function Page({ params }: PageProps<'/settings/integrations/[connectorKey]'>) {
  return <ConnectorPage connectorKey={(await params).connectorKey} />;
}
