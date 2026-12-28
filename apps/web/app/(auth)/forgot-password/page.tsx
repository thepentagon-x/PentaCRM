import type { Metadata } from 'next';
import { ForgotPassword } from '@/features/auth/auth';

export const metadata: Metadata = { title: 'Reset password' };
export default function Page() {
  return <ForgotPassword />;
}
