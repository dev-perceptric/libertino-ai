import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  poweredByHeader: false,
  // The dev badge sits over the account button in the sidebar's bottom-left corner.
  devIndicators: false,
  transpilePackages: ['@libertino/contracts'],
  // The chat lives at /chat/agent; the bare domain sends people there.
  redirects: async () => [{ source: '/', destination: '/chat/agent', permanent: false }],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
