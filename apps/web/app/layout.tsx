import type { Metadata } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { Providers } from '@/components/providers';
import '@/styles/globals.css';

export const metadata: Metadata = {
  title: { default: 'PentaCRM', template: '%s · PentaCRM' },
  robots: { index: false },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Each page is made for its request, because the script policy in proxy.ts changes every time.
  await connection();
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
