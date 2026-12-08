import type { NextConfig } from "next";
import { satelliteConfigWarning, validatePublicConfig } from "./lib/public-config";

if (process.env.NODE_ENV === "production") {
  validatePublicConfig(process.env);
  const satelliteWarning = satelliteConfigWarning(process.env);
  if (satelliteWarning) console.warn(satelliteWarning);
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    }];
  },
};

export default nextConfig;
