import { afterEach, describe, expect, it } from "vitest";
import { postGrant, readRewardsAnswer, retryDelayMinutes } from "./reel-star-delivery";

const grant = { ref: "lms-reel:r1:APPROVAL:0", email: "a@rdc.in", employeeCode: "E1", stars: 2, title: "Tip", reason: "approved" as const };

describe("reel Star delivery", () => {
  afterEach(() => { delete process.env.MASTER_API_KEY; delete process.env.REWARDS_URL; });

  it("treats granted and already-granted as done, everything else as try again", () => {
    expect(readRewardsAnswer(200, { status: "granted" })).toEqual({ delivered: true });
    expect(readRewardsAnswer(200, { status: "already-granted" })).toEqual({ delivered: true });
    expect(readRewardsAnswer(200, { status: "unknown-employee" })).toMatchObject({ delivered: false });
    expect(readRewardsAnswer(401, null)).toMatchObject({ delivered: false });
    expect(readRewardsAnswer(500, { status: "granted" })).toMatchObject({ delivered: false });
  });

  it("backs off from a minute up to an hour", () => {
    expect([0, 1, 2, 3, 10].map(retryDelayMinutes)).toEqual([1, 2, 4, 8, 60]);
  });

  it("posts to Rewards with the shared key, and never throws", async () => {
    process.env.MASTER_API_KEY = "k";
    process.env.REWARDS_URL = "http://rewards.test/rewards/";
    const seen: { url: string; key: string | null; body: unknown }[] = [];
    const good = (async (url: string, init: RequestInit) => {
      seen.push({ url, key: new Headers(init.headers).get("x-master-key"), body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ status: "granted" }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await postGrant(grant, good)).toEqual({ delivered: true });
    expect(seen[0]).toMatchObject({ url: "http://rewards.test/rewards/api/integrations/grant-stars", key: "k", body: { ref: "lms-reel:r1:APPROVAL:0", stars: 2 } });
    const down = (async () => { throw new Error("connect ECONNREFUSED"); }) as unknown as typeof fetch;
    expect(await postGrant(grant, down)).toEqual({ delivered: false, error: "connect ECONNREFUSED" });
  });

  it("does not try without the key", async () => {
    const never = (async () => { throw new Error("should not be called"); }) as unknown as typeof fetch;
    expect(await postGrant(grant, never)).toMatchObject({ delivered: false });
  });
});
