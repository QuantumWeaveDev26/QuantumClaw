import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  images: { unoptimized: true },
  outputFileTracingExcludes: {
    '*': ['./data/wa-chrome-profile/**', './data/quantumclaw-state.json'],
  },
};

export default nextConfig;
