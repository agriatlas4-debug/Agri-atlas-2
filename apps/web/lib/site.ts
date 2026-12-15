/* ==========================================================================
   Site metadata shared by server and client code.

   Kept out of components/landing.tsx on purpose: that module is "use client",
   and importing a value from it into a server component's `metadata` yields a
   client reference instead of a string — Next then renders no <title> at all.
   ========================================================================== */

export const LANDING_TITLE = "Agri-Atlas — Smart Greenhouse Monitoring for Kinigi Potatoes";

export const LANDING_DESCRIPTION =
  "Camera AI that spots potato blight, live greenhouse sensors and automated control — built for the Kinigi highlands. See the prototype features, how it works, and the live system status.";
