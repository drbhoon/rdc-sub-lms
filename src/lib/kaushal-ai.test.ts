import { afterEach, describe, expect, it, vi } from "vitest";
import { MIN_WORDS, buildEvaluation, clampScore, evaluateSetB, setBInput } from "./kaushal-ai";
import { BATCHING_SET_B } from "./kaushal-set-b-bank";
import { pickSetB } from "./kaushal-set-b";

const longAnswer = "I will stop the batching, check the weighbridge calibration, inform the supervisor and QC, and only restart after it is fixed.";

describe("Set B scoring", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("clamps a score to 0-5 in half marks", () => {
    expect(clampScore(7)).toBe(5);
    expect(clampScore(-2)).toBe(0);
    expect(clampScore(2.7)).toBe(2.5);
    expect(clampScore("nonsense")).toBe(0);
  });

  it("totals the questions in code, and gives nothing for a short answer whatever the model said", () => {
    const qa = [{ question: "Q1", answer: longAnswer }, { question: "Q2", answer: "too short" }, { question: "Q3", answer: longAnswer }];
    const result = buildEvaluation(qa, { questions: [{ score: 4, feedback: "good" }, { score: 5, feedback: "great" }, { score: 3.5, feedback: "ok" }], strengths: ["a", "b", "c", "d"], improvements: [], summary: "s" });
    expect(result.questions.map((q) => q.score)).toEqual([4, 0, 3.5]);
    expect(result.questions[1].feedback).toContain(String(MIN_WORDS));
    expect(result.points).toBe(7.5);
    expect(result.max).toBe(15);
    expect(result.strengths).toHaveLength(3);
  });

  it("matches the model's marks by position, and a missing mark is zero", () => {
    const qa = [{ question: "Q1", answer: longAnswer }, { question: "Q2", answer: longAnswer }];
    const result = buildEvaluation(qa, { questions: [{ score: 5, feedback: "x" }] });
    expect(result.questions.map((q) => q.score)).toEqual([5, 0]);
  });

  it("lists every question for the model, with a marker for no answer", () => {
    expect(setBInput([{ question: "Q1", answer: "" }])).toContain("Answer: (no answer)");
  });

  it("calls the AI with a strict schema and returns the scored result", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const reply = { questions: [{ number: 1, score: 4, feedback: "fine" }], strengths: ["s"], improvements: ["i"], summary: "ok" };
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ output: [{ content: [{ type: "output_text", text: JSON.stringify(reply) }] }] }), { status: 200 }));
    const result = await evaluateSetB("kaushal_batching", [{ question: "Q1", answer: longAnswer }], { fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(result.points).toBe(4);
    const body = JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(body.text.format).toMatchObject({ type: "json_schema", strict: true });
    expect(body.instructions).toContain("Kaushal Batching");
  });

  it("retries an overloaded AI, but not a refusal", async () => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    const ok = new Response(JSON.stringify({ output: [{ content: [{ type: "output_text", text: JSON.stringify({ questions: [{ score: 5, feedback: "f" }], strengths: [], improvements: [], summary: "" }) }] }] }), { status: 200 });
    const busy = vi.fn().mockResolvedValueOnce(new Response("busy", { status: 503 })).mockResolvedValueOnce(ok);
    const result = await evaluateSetB("kaushal_mm", [{ question: "Q", answer: longAnswer }], { fetchImpl: busy as unknown as typeof fetch, pauseMs: 0 });
    expect(result.points).toBe(5);
    expect(busy).toHaveBeenCalledTimes(2);

    const refused = vi.fn(async () => new Response("no", { status: 401 }));
    await expect(evaluateSetB("kaushal_mm", [{ question: "Q", answer: longAnswer }], { fetchImpl: refused as unknown as typeof fetch, pauseMs: 0 })).rejects.toThrow(/refused/);
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it("says plainly when there is no key", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    await expect(evaluateSetB("kaushal_mm", [{ question: "Q", answer: longAnswer }])).rejects.toThrow(/OPENAI_API_KEY/);
  });
});

describe("dealing Set B", () => {
  it("Batching deals 7 from set 1 and 3 from set 2", () => {
    const group = new Map(BATCHING_SET_B.map((q) => [q.text, q.group]));
    for (let run = 0; run < 20; run += 1) {
      const dealt = pickSetB("kaushal_batching");
      expect(dealt).toHaveLength(10);
      expect(new Set(dealt).size).toBe(10);
      expect(dealt.filter((text) => group.get(text) === 1)).toHaveLength(7);
      expect(dealt.filter((text) => group.get(text) === 2)).toHaveLength(3);
    }
  });

  it("the other two deal ten different questions", () => {
    for (const type of ["kaushal_mm", "kaushal_tech"] as const) {
      const dealt = pickSetB(type);
      expect(dealt).toHaveLength(10);
      expect(new Set(dealt).size).toBe(10);
    }
  });

  it("is repeatable with a fixed source of randomness", () => {
    const fixed = () => 0.3;
    expect(pickSetB("kaushal_tech", fixed)).toEqual(pickSetB("kaushal_tech", fixed));
  });
});
