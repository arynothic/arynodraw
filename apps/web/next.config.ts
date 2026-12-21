import type { NextConfig } from 'next';

const config: NextConfig = {
  transpilePackages: ['@aryno/types', '@aryno/validation', '@aryno/collaboration', '@aryno/ui'],
  poweredByHeader: false,
  async rewrites() {
    const target = process.env.API_PROXY_TARGET;
    if (!target) return [];
    const { origin } = new URL(target);
    return [
      { source: '/api/:path*', destination: `${origin}/api/:path*` },
      { source: '/ws/:path*', destination: `${origin}/ws/:path*` },
    ];
  },
};
export default config;
