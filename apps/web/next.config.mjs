/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@nexus/shared', '@nexus/contracts'],
  async rewrites() {
    const apiBase = (process.env.NEXUS_API_INTERNAL_URL || 'http://127.0.0.1:3001').replace(
      /\/+$/,
      ''
    );
    return [
      {
        source: '/api/v1/:path*',
        destination: `${apiBase}/api/v1/:path*`,
      },
      {
        source: '/health',
        destination: `${apiBase}/health`,
      },
    ];
  },
};

export default nextConfig;
