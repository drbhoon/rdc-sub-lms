import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ env: { PROCTOR_URL: "http://proctor", PROCTOR_API_KEY: "k".repeat(32), PROCTOR_PUBLIC_PATH: "/proctor" } }));
const picture = Buffer.from("UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=", "base64");
let photo: { image: Buffer } | null = { image: picture };
vi.mock("@/lib/db", () => ({ db: { userPhoto: { findUnique: async () => photo } } }));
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

describe("the LMS photo", () => {
  const attempt = { id: "a1", title: "Final" }; const person = { code: "T1", name: "T", email: "t@example.com" };
  /** The service: asks for the photo until it has been given one it can use. */
  function service(usable: boolean) {
    let has = false;
    vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit = {}) => {
      const path = String(url).replace("http://proctor", ""); const body = JSON.parse(String(init.body));
      calls.push({ method: init.method ?? "GET", url: path, body });
      if (path === "/api/app/refs/profile") { if (!usable) return new Response(JSON.stringify({ ok: false, issues: ["no_face"] }), { status: 422 }); has = true; return new Response("{}"); }
      return new Response(JSON.stringify({ session_id: "s", token: "t", status: "created", mode: "enforce", has_reference: has, need_photo: !has }));
    });
  }
  it("is handed over the first time, as a JPEG, and the test then opens with it", async () => {
    photo = { image: picture }; service(true);
    const grant = await (await proctor()).openWatchedSession(attempt, "u1", person);
    expect(grant.has_reference).toBe(true);
    expect(calls.map((c) => c.url)).toEqual(["/api/app/sessions", "/api/app/refs/profile", "/api/app/sessions"]);
    const sent = calls[1].body as { image: string; version: string; person_id: string };
    expect(sent.person_id).toBe("T1");
    expect(sent.image).toMatch(/^data:image\/jpeg;base64,\/9j\//);
    expect(sent.version).toBe((calls[0].body as { photo_version: string }).photo_version);
  });
  it("that cannot be used, or is missing, does not keep anyone from the test", async () => {
    service(false);
    expect((await (await proctor()).openWatchedSession(attempt, "u1", person)).session_id).toBe("s");
    photo = null; service(true);
    expect((await (await proctor()).openWatchedSession(attempt, "u1", person)).session_id).toBe("s");
    photo = { image: picture };
  });
});

describe("a photo without one clear face", () => {
  const person = { code: "T1", name: "T", email: "t@example.com" };
  const answers = (map: Record<string, [number, unknown]>) => vi.stubGlobal("fetch", async (url: string | URL) => {
    const [status, body] = map[new URL(String(url)).pathname] ?? [500, {}];
    return new Response(JSON.stringify(body), { status });
  });
  it("keeps a proctored test from starting, unless they have a test photo", async () => {
    const { hasPhotoToCompare } = await proctor();
    answers({ "/api/app/refs/profile": [422, { issues: ["no_face"] }], "/api/app/refs": [200, { refs: [] }] });
    expect(await hasPhotoToCompare("u1", person)).toBe(false);
    answers({ "/api/app/refs/profile": [422, { issues: ["no_face"] }], "/api/app/refs": [200, { refs: [{ id: "r" }] }] });
    expect(await hasPhotoToCompare("u1", person)).toBe(true);
    answers({ "/api/app/refs/profile": [200, { ok: true }] });
    expect(await hasPhotoToCompare("u1", person)).toBe(true);
  });
  it("is told by the service; one that is down keeps nobody out", async () => {
    const { checkPhoto, hasPhotoToCompare } = await proctor();
    answers({ "/api/app/photo-check": [200, { usable: false, issues: ["no_face"] }] });
    expect(await checkPhoto(picture)).toEqual({ usable: false, issues: ["no_face"] });
    vi.stubGlobal("fetch", async () => { throw new TypeError("fetch failed"); });
    expect(await checkPhoto(picture)).toBeNull();
    expect(await hasPhotoToCompare("u1", person)).toBe(true);
  });
});

describe("stopped tests", () => {
  it("are told with their reason, and a service that is down stops nobody", async () => {
    vi.resetModules();
    const { stoppedReasons } = await import("./proctor-stopped");
    expect((await stoppedReasons([])).size).toBe(0);
    expect(calls).toHaveLength(0);
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ stopped: { a1: "app_switch" } })));
    expect([...await stoppedReasons(["a1", "a2"])]).toEqual([["a1", "app_switch"]]);
    vi.stubGlobal("fetch", async () => new Response("no", { status: 500 }));
    expect((await stoppedReasons(["a1"])).size).toBe(0);
    vi.stubGlobal("fetch", async () => { throw new TypeError("fetch failed"); });
    expect((await stoppedReasons(["a1"])).size).toBe(0);
  });
});
