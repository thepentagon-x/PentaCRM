import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  transpilePackages: ['@pentacrm/ui', '@pentacrm/contracts', '@pentacrm/domain'],
  poweredByHeader: false,
  // The AI may take up to two minutes. Next.js would give up after 30 seconds.
  experimental: { proxyTimeout: 300_000 },
  // Used in development. In production the reverse proxy sends /api to the API before Next.js sees it.
  rewrites: async () => [
    { source: '/api/:path*', destination: `${process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4100'}/api/:path*` },
  ],
};

export default config;
