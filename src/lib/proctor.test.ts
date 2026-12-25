import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: { PROCTOR_URL: "http://proctor", PROCTOR_API_KEY: "k".repeat(32), PROCTOR_PUBLIC_PATH: "/proctor" } }));
vi.mock("@/lib/master", () => ({ fetchMasterByCodes: vi.fn(), masterConfigured: () => false }));

/** The proctor service: what it is asked, and which tests it has on. */
let on: string[]; let down: boolean; let calls: { method: string; url: string; body: unknown }[];
async function proctor() { vi.resetModules(); return import("./proctor"); }

beforeEach(() => {
  on = ["final-v1"]; down = false; calls = [];
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit = {}) => {
    if (down) throw new TypeError("fetch failed");
    const method = init.method ?? "GET";
    calls.push({ method, url: String(url), body: init.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(method === "GET" ? { proctored: on } : { ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
});

describe("a new version of a proctored test", () => {
  it("stays proctored", async () => {
    const said = await (await proctor()).carryProctoring(["final-v1"], "final-v2", "hr@rdc.in");
    expect(calls.at(-1)).toMatchObject({ method: "PUT", body: { proctored: true, by: "hr@rdc.in" } });
    expect(calls.at(-1)!.url).toContain("final-v2");
    expect(said).toContain("stays proctored");
  });
  it("is left alone when the old one was not proctored, or it already is", async () => {
    const { carryProctoring } = await proctor();
    expect(await carryProctoring(["quiz-v1"], "quiz-v2", "x")).toBe("");
    on = ["final-v1", "final-v2"];
    expect(await carryProctoring(["final-v1"], "final-v2", "x")).toBe("");
    expect(calls.every((call) => call.method === "GET")).toBe(true);
  });
  it("says so when the service cannot be asked, and does not fail the upload", async () => {
    down = true;
    expect(await (await proctor()).carryProctoring(["final-v1"], "final-v2", "x")).toContain("could not be confirmed");
  });
});

describe("when the service is down", () => {
  it("a test known to be proctored is still treated as one", async () => {
    const { isProctored } = await proctor();
    expect(await isProctored("final-v1")).toBe(true);
    down = true;
    expect(await isProctored("final-v1")).toBe(true);
    expect(await isProctored("quiz-v1")).toBe(false);
  });
  it("a submit is not held back", async () => {
    down = true;
    await expect((await proctor()).finishSession({ id: "a", startedAt: new Date(), assessment: { id: "final-v1", title: "Final" }, person: { code: "T1", name: "T", email: "t@example.com" } })).resolves.toBeUndefined();
  });
});
