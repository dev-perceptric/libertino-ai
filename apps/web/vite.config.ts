import path from "node:path";
import * as dotenv from "dotenv";
import { reactRouter } from "@react-router/dev/vite";
import { defineConfig } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

dotenv.config({ path: path.resolve(__dirname, ".env") });

// Expose only vars starting with VITE_
const viteEnv = Object.keys(process.env)
  .filter((k) => k.startsWith("VITE_"))
  .reduce<Record<string, string>>((a, k) => {
    a[k] = process.env[k] ?? "";
    return a;
  }, {});

export default defineConfig(() => ({
  define: {
    "process.env": JSON.stringify(viteEnv),
  },
  build: {
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: {
        // Without groups every icon and helper that pages share gets a file of its own, more than 400 for one page.
        // Keep whatever brings a big library, such as the text editor or the charts, out of the groups: every page
        // loads them.
        codeSplitting: {
          groups: [
            {
              name: "blocks",
              test: /\/packages\/(blocks\/dist\/(?!charts\/)|hooks\/dist\/)/,
              minShareCount: 8,
              priority: 1,
            },
            {
              name: "ui",
              test: /\/node_modules\/(@makeplane\/propel|@base-ui\/react|@floating-ui)\//,
              minShareCount: 3,
            },
            { name: "core", test: /\/apps\/web\/(hooks|helpers|services|store|lib)\//, minShareCount: 8 },
          ],
        },
        // The groups need each other, so every part has to run in the order of the source
        strictExecutionOrder: true,
      },
    },
  },
  plugins: [reactRouter(), tsconfigPaths({ projects: [path.resolve(__dirname, "tsconfig.json")] })],
  resolve: {
    alias: {
      // Next.js compatibility shims used within web
      "next/link": path.resolve(__dirname, "app/compat/next/link.tsx"),
      "next/navigation": path.resolve(__dirname, "app/compat/next/navigation.ts"),
      "next/script": path.resolve(__dirname, "app/compat/next/script.tsx"),
    },
    dedupe: ["react", "react-dom"],
  },
  server: {
    host: "127.0.0.1",
  },
  // No SSR-specific overrides needed; alias resolves to ESM build
}));
