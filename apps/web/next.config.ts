import type { NextConfig } from "next";

/**
 * Two build targets:
 *
 *   pnpm build:web         normal Next build in `.next` (Vercel runs it).
 *   pnpm build:web:static  NEXT_BUILD_TARGET=static -> HTML export in `out/`,
 *                          copied to `apps/api/static_build` so Flask serves the
 *                          dashboard on :8000 (the Pi has no Node runtime).
 *
 * `trailingSlash` makes each route a directory (`monitoring/index.html`), which
 * lets Flask answer both /monitoring and /monitoring/.
 *
 * Tailwind runs through the Turbopack loader (Next 16's default bundler), which
 * is the setup the Next.js CSS guide documents for Tailwind v4.
 */
const staticExport = process.env.NEXT_BUILD_TARGET === "static";

// Vercel builds the dashboard separately from the API. Default to the hosted
// API when the Vercel project has no NEXT_PUBLIC_API_BASE configured; local,
// static-export (Pi) and explicit env builds keep their own base.
const vercelApiBase =
  process.env.VERCEL && !process.env.NEXT_PUBLIC_API_BASE
    ? "https://agri-atlas-api.up.railway.app"
    : undefined;

const nextConfig: NextConfig = {
  output: staticExport ? "export" : undefined,
  env: vercelApiBase ? { NEXT_PUBLIC_API_BASE: vercelApiBase } : undefined,
  trailingSlash: true,
  reactStrictMode: true,
  transpilePackages: ["@agri/contracts"],
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
      },
    },
  },
};

export default nextConfig;
