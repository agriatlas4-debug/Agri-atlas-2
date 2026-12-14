import type { NextConfig } from "next";

/**
 * The dashboard is a static export: Flask serves the built HTML/CSS/JS on the
 * API host. There is no Node runtime in production.
 *
 * `trailingSlash` makes each route a directory (`monitoring/index.html`), which
 * lets Flask answer both /monitoring and /monitoring/.
 *
 * Tailwind runs through the Turbopack loader (Next 16's default bundler), which
 * is the setup the Next.js CSS guide documents for Tailwind v4.
 */
const nextConfig: NextConfig = {
  output: "export",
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
