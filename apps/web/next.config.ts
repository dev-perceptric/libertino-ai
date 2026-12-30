import path from "node:path";
import type { NextConfig } from "next";
import { APP_URL, CHAT_OPEN, SITE_URL, SOCIAL_PATH, STUDIO_PATH } from "./src/lib/addresses.ts";

const onApp = [{ type: 'host' as const, value: new URL(APP_URL).hostname }];

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  poweredByHeader: false,
  // The dev badge sits over the account button in the sidebar's bottom-left corner.
  devIndicators: false,
  transpilePackages: ['@libertino/contracts'],
  // One server, two addresses. SITE_URL shows the homepage, src/app/home.html, APP_URL shows the studio.
  rewrites: async () => ({
    beforeFiles: [
      { source: '/', has: onApp, destination: '/chat/agent' },
      { source: '/', destination: '/home.html' },
    ],
    afterFiles: [],
    fallback: [],
  }),
  // Each page has one home. /chat/agent is where the chat was before it got its own address.
  redirects: async () => [
    ...(CHAT_OPEN
      ? [{ source: '/chat/agent', missing: onApp, destination: `${APP_URL}/`, permanent: false }, { source: '/chat/agent', has: onApp, destination: '/', permanent: false }]
      : [{ source: '/chat/agent', destination: `${APP_URL}${STUDIO_PATH}`, permanent: false }, { source: '/', has: onApp, destination: STUDIO_PATH, permanent: false }]),
    { source: '/studio/:path*', missing: onApp, destination: `${APP_URL}/studio/:path*`, permanent: false },
    // Post for Me sends people back to /studio after a network's sign-in, and so did Stripe for a new plan.
    ...['isSuccess', 'plan'].map((key) => ({ source: '/studio', has: [...onApp, { type: 'query' as const, key }], destination: SOCIAL_PATH, permanent: false })),
    { source: '/login', missing: onApp, destination: `${APP_URL}/login`, permanent: false },
    { source: '/home.html', has: onApp, destination: `${SITE_URL}/`, permanent: false },
    { source: '/:page(privacy|terms|rules|support)', has: onApp, destination: `${SITE_URL}/:page`, permanent: false },
    ...['examples', 'for', 'tools', 'how-to', 'tests', 'models'].map((section) => ({ source: `/${section}/:path*`, has: onApp, destination: `${SITE_URL}/${section}/:path*`, permanent: false })),
    { source: '/help/:path*', has: onApp, destination: `${SITE_URL}/help/:path*`, permanent: false },
    { source: '/blog/:path*', has: onApp, destination: `${SITE_URL}/blog/:path*`, permanent: false },
  ],
  // Only the chat may open the page that hands over old chats.
  headers: async () => [{ source: '/move', headers: [{ key: 'Content-Security-Policy', value: `frame-ancestors ${APP_URL}` }] }],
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
