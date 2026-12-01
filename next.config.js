/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  // E2E tests build into their own folder so they don't clobber the dev server's .next.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  experimental: {
    serverActions: {
      bodySizeLimit: '2mb',
    },
  },
  // Enable streaming responses
  async headers() {
    return [
      {
        source: '/api/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
