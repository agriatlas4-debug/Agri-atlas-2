import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const config = [
  ...nextVitals,
  ...nextTs,
  {
    ignores: [".next/**", "out/**", "next-env.d.ts"],
  },
  {
    rules: {
      // The dashboard renders plain <img> for the MJPEG camera stream on purpose.
      "@next/next/no-img-element": "off",
      "react/no-unescaped-entities": "off",
      // The farm state is synced from external systems (SSE stream, sessionStorage,
      // server settings) inside effects and event callbacks, which is the intended use.
      "react-hooks/set-state-in-effect": "off",
    },
  },
];

export default config;
