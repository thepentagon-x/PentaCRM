import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Login } from '@/features/auth/auth';

export const metadata: Metadata = { title: 'Log in' };
export default function Page() {
  // Nobody has a password in the showcase.
  if (process.env.NEXT_PUBLIC_SHOWCASE === 'true') redirect('/dashboard');
  return <Login />;
}
