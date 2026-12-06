import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./i18n/request.ts');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The VM image (Dockerfile.web) runs the self-contained server; Vercel builds stay as they are.
  ...(process.env.BUILD_STANDALONE === '1' ? { output: 'standalone' } : {}),
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'assets.coingecko.com' },
      { protocol: 'https', hostname: 'coin-images.coingecko.com' },
      { protocol: 'https', hostname: 'raw.githubusercontent.com' },
      { protocol: 'https', hostname: 'cdn.helius-rpc.com' },
      { protocol: 'https', hostname: 'cdn.dexscreener.com' },
    ],
  },
  // @vercel/functions stays one module per process: its in-memory cache replaces Runtime Cache off Vercel.
  serverExternalPackages: ['@prisma/client', 'bcryptjs', 'ccxt', '@vercel/functions'],
};

export default withNextIntl(nextConfig);
