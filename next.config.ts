import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  images: { unoptimized: true },
  outputFileTracingExcludes: {
    '*': ['./data/wa-chrome-profile/**', './data/quantumclaw-state.json'],
  },
  async headers() {
    return [
      {
        source: '/qone-autopilot.apk',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-store, no-cache, must-revalidate, max-age=0',
          },
          {
            key: 'Content-Type',
            value: 'application/vnd.android.package-archive',
          },
        ],
      },
    ];
  },
};

export default nextConfig;
