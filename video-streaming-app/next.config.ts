import type { NextConfig } from "next";

const streamCustomerCode =
  process.env.NEXT_PUBLIC_CLOUDFLARE_STREAM_CUSTOMER_CODE;

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
        pathname: "/**",
      },
      ...(streamCustomerCode
        ? [
            {
              protocol: "https" as const,
              hostname: `customer-${streamCustomerCode}.cloudflarestream.com`,
              pathname: "/**",
            },
          ]
        : []),
    ],
  },
};

export default nextConfig;
