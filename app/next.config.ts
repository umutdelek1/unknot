import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // @unknot/ubl ships TypeScript source (imports use .ts extensions); Next compiles it.
  transpilePackages: ["@unknot/ubl"],
};

export default nextConfig;
