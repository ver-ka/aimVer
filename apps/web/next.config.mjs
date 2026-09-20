/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@sens/sim", "@sens/sensmath", "@sens/input", "@sens/store", "@sens/render"],
  reactStrictMode: true,
};

export default nextConfig;
