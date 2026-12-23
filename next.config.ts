import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // mongoose relies on Node.js APIs; keep it out of the bundler.
  serverExternalPackages: ["mongoose", "bcryptjs"],
  poweredByHeader: false,
  // A package-lock.json in the parent folder would otherwise be picked as the workspace root.
  turbopack: { root: process.cwd() },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
