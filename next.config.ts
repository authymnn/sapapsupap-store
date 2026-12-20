import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ["@vercel/blob", "sharp"],
  outputFileTracingIncludes: {
    "/api/ig-qr": ["./src/assets/fonts/**/*", "./public/logo.jpg"],
  },
};

export default nextConfig;
