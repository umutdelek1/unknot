import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The workspace packages ship TypeScript source (imports use .ts extensions); Next compiles them.
  transpilePackages: ["@unknot/ubl", "@unknot/client", "@unknot/solver"],
};

export default nextConfig;
