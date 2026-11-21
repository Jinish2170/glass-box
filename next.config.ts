import type { NextConfig } from "next";

// The Phoenix trace viewer is served by its own process; the site shows it under /phoenix.
// Phoenix is started with PHOENIX_HOST_ROOT_PATH=/phoenix, so the pages it serves link to /phoenix/..., but it expects
// the proxy to strip that prefix before forwarding.
const PHOENIX_URL = process.env.PHOENIX_URL || "http://127.0.0.1:6006";

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  // The glass box used to live at /preview; old links and scan ids keep working.
  async redirects() {
    return [{ source: "/preview", destination: "/", permanent: false }];
  },
  async rewrites() {
    return [{ source: "/phoenix/:path*", destination: `${PHOENIX_URL}/:path*` }];
  },
};

export default nextConfig;
