import type { NextConfig } from 'next';

const config: NextConfig = {
  transpilePackages: ['@aryno/types', '@aryno/validation', '@aryno/collaboration', '@aryno/ui'],
  poweredByHeader: false,
};
export default config;
