import path from 'node:path';
import type { NextConfig } from 'next';

/** The showcase has no API to pass requests on to, and Vercel packs the app in its own way. */
const isShowcase = process.env.NEXT_PUBLIC_SHOWCASE === 'true';

const config: NextConfig = {
  // Always given a value: only then is the check settled in the build, and the showcase left out of the normal one.
  env: { NEXT_PUBLIC_SHOWCASE: String(isShowcase) },
  output: isShowcase ? undefined : 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  transpilePackages: ['@pentacrm/ui', '@pentacrm/contracts', '@pentacrm/domain'],
  poweredByHeader: false,
  // Used in development. In production the reverse proxy sends /api to the API before Next.js sees it.
  rewrites: async () =>
    isShowcase
      ? []
      : [
          {
            source: '/api/:path*',
            destination: `${process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4100'}/api/:path*`,
          },
        ],
};

export default config;
