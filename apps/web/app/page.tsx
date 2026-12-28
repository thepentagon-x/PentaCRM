import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { Home } from '@/features/home/home';
import { lastLook } from '@/lib/look';

export const metadata: Metadata = {
  title: { absolute: 'PentaCRM' },
  description: 'Leads from your website, ads, WhatsApp, calls and email, in one place for your team.',
};

export default async function HomePage() {
  const jar = await cookies();
  // Only decides what the button says. The API decides who may see anything.
  const isSignedIn = process.env.NEXT_PUBLIC_SHOWCASE === 'true' || jar.has('pentacrm') || jar.has('__Host-pentacrm');
  return <Home isSignedIn={isSignedIn} mode={(await lastLook()).mode} />;
}
