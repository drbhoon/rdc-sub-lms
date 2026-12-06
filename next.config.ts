import type { NextConfig } from "next";

// Mounted under /lms on the HR platform, at the root locally and on Railway.
// basePath is baked into the bundle at build time, so BASE_PATH must be a
// Docker build arg AND stay in the runtime env (next.config is re-evaluated
// when the server starts).
const basePath = process.env.BASE_PATH || "";

const nextConfig: NextConfig = {
  // pdf-parse drives pdf.js, which loads its worker file by path at run time; bundled, that file goes missing and every
  // PDF text read fails. Left out of the bundle, it loads from node_modules as it does everywhere else.
  serverExternalPackages: ["pdf-parse", "pdfjs-dist"],
  experimental: {
    serverActions: { bodySizeLimit: "100mb" },
    // src/proxy.ts runs on API routes too, and Next.js then passes on only the first 10 MB of a request
    // body. A reel is sent in one request and may be 40 MB, so allow that plus its form fields
    // (lib/upload-limits.test.ts holds this to the reel limits). Larger course content is sent in pieces.
    proxyClientMaxBodySize: "45mb",
  },
  ...(basePath ? { basePath } : {}),
  env: {
    // Consumed on the client by src/lib/base-path.ts
    NEXT_PUBLIC_BASE_PATH: basePath,
  },
};

export default nextConfig;
