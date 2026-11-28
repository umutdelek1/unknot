import type { NextConfig } from "next";
import { resolve } from "node:path";

const nextConfig: NextConfig = {
  // The workspace packages ship TypeScript source (imports use .ts extensions); Next compiles it.
  transpilePackages: ["@unknot/ubl", "@unknot/client", "@unknot/solver"],
  // The server derives its keys with scripts/lib/keys.ts and reads scripts/devnet.json (both outside app/).
  experimental: { externalDir: true },
  // Trace server files from the repo root, so the functions on Vercel (Root Directory "app") include them.
  outputFileTracingRoot: resolve(import.meta.dirname, ".."),
};

export default nextConfig;
