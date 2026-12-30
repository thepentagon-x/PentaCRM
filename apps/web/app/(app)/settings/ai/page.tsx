import type { Metadata } from 'next';
import { AiSettingsPage } from '@/features/ai/settings';

export const metadata: Metadata = { title: 'AI assistant settings' };
export default function Page() {
  return <AiSettingsPage />;
}
