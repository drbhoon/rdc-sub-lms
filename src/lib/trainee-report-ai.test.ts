import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { buildReportEvaluation, evaluateReport, evaluationPrompt, judgeOverlap, reportContent } from "./trainee-report-ai";

describe("the evaluation is added up by us, not by the model", () => {
  test("six criteria, in our order and with our names, scores clamped to 0-5", () => {
    const e = buildReportEvaluation("ops", {
      criteria: [{ score: 5, insight: "a" }, { score: 9, insight: "b" }, { score: -2, insight: "c" }, { score: 3.6, insight: "d" }, { score: "x", insight: "" }],
      executive_summary: "ok", strengths: ["1", "2", "3", "4"], gaps: [], roadmap: ["r"],
    });
    expect(e.criteria.map((c) => c.score)).toEqual([5, 5, 0, 4, 0, 0]);
    expect(e.criteria[0].name).toBe("Contributions to SARTAJ Improvement");
    expect(e.criteria[4].insight).toBe("Not assessed.");
    expect(e.points).toBe(14);
    expect(e.percent).toBe(46.7);
    expect(e.strengths).toHaveLength(3);
  });
  test("Sales has its own first criterion and the zero-volume rule", () => {
    expect(buildReportEvaluation("sales", {}).criteria[0].name).toBe("Contribution to Sales Improvement");
    expect(evaluationPrompt("sales")).toContain("zero actual concrete volume");
    expect(evaluationPrompt("ops")).not.toContain("zero actual concrete volume");
    expect(evaluationPrompt("ops")).toContain("fewer than 10 words");
  });
});

describe("what the model is sent", () => {
  test("a PDF or photo goes as a file; a Word document goes as its text", () => {
    expect(JSON.stringify(reportContent({ fileData: Buffer.from("x"), mime: "application/pdf", text: "t" }))).toContain("input_file");
    expect(JSON.stringify(reportContent({ fileData: Buffer.from("x"), mime: "image/jpeg", text: "t" }))).toContain("input_image");
    expect(reportContent({ fileData: Buffer.from("x"), mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", text: "my text" })).toBe("Monthly report:\n\nmy text");
  });
});

describe("calls", () => {
  const saved = process.env.OPENAI_API_KEY;
  beforeEach(() => { process.env.OPENAI_API_KEY = "test"; });
  afterEach(() => { process.env.OPENAI_API_KEY = saved; });
  const reply = (obj: unknown) => new Response(JSON.stringify({ output: [{ content: [{ type: "output_text", text: JSON.stringify(obj) }] }] }), { status: 200 });

  test("a good reply is scored", async () => {
    const fetchImpl = (async () => reply({ criteria: Array.from({ length: 6 }, () => ({ name: "n", score: 4, insight: "i" })), executive_summary: "s", strengths: [], gaps: [], roadmap: [] })) as unknown as typeof fetch;
    const e = await evaluateReport("ops", { fileData: null, mime: null, text: "hello" }, { fetchImpl });
    expect(e.points).toBe(24);
    expect(e.percent).toBe(80);
  });
  test("an overloaded service is retried, a refused key is not", async () => {
    let calls = 0;
    const flaky = (async () => { calls += 1; return calls < 3 ? new Response("{}", { status: 503 }) : reply({ verdict: "template", explanation: "headings" }); }) as unknown as typeof fetch;
    const out = await judgeOverlap({ kind: "copy", share: 30, passages: [{ words: 12, text: "x" }] }, { subject: "A", other: "B" }, { fetchImpl: flaky, pauseMs: 0 });
    expect(out).toEqual({ verdict: "template", explanation: "headings" });
    expect(calls).toBe(3);

    let refused = 0;
    const denied = (async () => { refused += 1; return new Response(JSON.stringify({ error: { message: "bad key" } }), { status: 401 }); }) as unknown as typeof fetch;
    await expect(judgeOverlap({ kind: "copy", share: 30, passages: [] }, { subject: "A", other: "B" }, { fetchImpl: denied, pauseMs: 0 })).rejects.toThrow(/401/);
    expect(refused).toBe(1);
  });
  test("an unknown verdict is treated as copied, so a flag is never silently lost", async () => {
    const fetchImpl = (async () => reply({ verdict: "dunno", explanation: "" })) as unknown as typeof fetch;
    expect((await judgeOverlap({ kind: "copy", share: 30, passages: [] }, { subject: "A", other: "B" }, { fetchImpl })).verdict).toBe("copied");
  });
});
