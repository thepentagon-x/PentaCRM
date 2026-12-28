import type { Metadata } from 'next';
import { RolesPage } from '@/features/settings/users';

export const metadata: Metadata = { title: 'Roles and permissions' };
export default function Page() {
  return <RolesPage />;
}
