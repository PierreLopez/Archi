import type { NextConfig } from "next";

const config: NextConfig = {
  async rewrites() {
    const api = process.env.ARCHI_API_URL;
    if (!api) return [];
    return [{ source: "/api/:path*", destination: `${api}/api/:path*` }];
  },
};

export default config;
