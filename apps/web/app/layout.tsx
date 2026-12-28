import type { Metadata } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { Providers } from '@/components/providers';
import { lastLook } from '@/lib/look';
import { appearanceStyle } from '@/lib/theme';
import '@/styles/globals.css';

export const metadata: Metadata = {
  title: { default: 'PentaCRM', template: '%s · PentaCRM' },
  robots: { index: false },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Each page is made for its request, because the script policy in proxy.ts changes every time.
  await connection();
  return (
    <html lang="en" style={appearanceStyle(await lastLook())}>
      {/* Browser extensions such as Grammarly add attributes here before React starts. Only this element is excused. */}
      <body suppressHydrationWarning>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
