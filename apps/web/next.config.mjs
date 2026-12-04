/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@nexus/shared', '@nexus/contracts'],
};

export default nextConfig;
