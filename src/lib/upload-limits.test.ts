import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { MAX_REEL_BYTES } from "./reels";
import { uploadFailureMessage } from "./send-video";
import { STAFF_REEL_MAX_BYTES } from "./staff-reels";

function bytesOf(limit: unknown): number {
  if (typeof limit === "number") return limit;
  const match = /^(\d+)mb$/i.exec(String(limit));
  return match ? Number(match[1]) * 1024 * 1024 : 0;
}

describe("the request proxy lets a whole reel through", () => {
  // src/proxy.ts runs on API routes too, and Next.js hands a route only the first 10 MB of a body unless told
  // otherwise. A 15 MB reel arrived cut in half and was refused as if no file had been chosen.
  const limit = bytesOf((nextConfig.experimental as { proxyClientMaxBodySize?: unknown } | undefined)?.proxyClientMaxBodySize);

  it.each([["staff reel", STAFF_REEL_MAX_BYTES], ["course reel", MAX_REEL_BYTES]])("allows the largest %s with its form fields", (_name, max) => {
    expect(limit).toBeGreaterThanOrEqual(max + 1_000_000);
  });
});

describe("uploadFailureMessage", () => {
  it("always says something", () => {
    for (const status of [0, 401, 413, 429, 500, 502, 504]) expect(uploadFailureMessage(status).length).toBeGreaterThan(20);
    expect(uploadFailureMessage(502)).toContain("502");
  });
});
