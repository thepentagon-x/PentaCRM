import { appearance, DEFAULT_APPEARANCE } from '@pentacrm/contracts';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import { Providers } from '@/components/providers';
import { LOOK_COOKIE, appearanceStyle } from '@/lib/theme';
import '@/styles/globals.css';

export const metadata: Metadata = {
  title: { default: 'PentaCRM', template: '%s · PentaCRM' },
  robots: { index: false },
};

/** What this browser showed last, so a dark page does not flash white first. Checked, as anyone can edit a cookie. */
async function lastLook() {
  try {
    return appearance.parse(JSON.parse((await cookies()).get(LOOK_COOKIE)?.value ?? ''));
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Each page is made for its request, because the script policy in proxy.ts changes every time.
  await connection();
  return (
    <html lang="en" style={appearanceStyle(await lastLook())}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
