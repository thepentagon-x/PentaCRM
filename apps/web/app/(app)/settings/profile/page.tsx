import type { Metadata } from 'next';
import { ProfilePage } from '@/features/settings/general';

export const metadata: Metadata = { title: 'Your profile' };
export default function Page() {
  return <ProfilePage />;
}
