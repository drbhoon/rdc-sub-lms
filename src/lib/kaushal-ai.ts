/**
 * Set B (subjective) scoring for the Kaushal certifications.
 *
 * The marking rules are the ones each paper has always used, carried over unchanged from the EVAL app. The
 * model returns a score per question as data and the app adds them up, so Set B, the final score and
 * PASS/FAIL are numbers HR can sort, filter and export, not text inside a report.
 */
import type { KaushalType } from "./kaushal-rules";

export type SetBAnswer = { question: string; answer: string };

export type SetBEvaluation = {
  questions: { question: string; answer: string; score: number; feedback: string }[];
  strengths: string[];
  improvements: string[];
  summary: string;
  points: number;
  max: number;
  scoredAt: string;
};

/** An answer shorter than this earns nothing, whatever the model says (assessment rule). */
export const MIN_WORDS = 10;

export const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

const COMMON = `## SCORING (each question 0 to 5)
5 = Excellent: correct, practical, safe; identifies the issue and takes the proper action, with escalation where required.
4 = Good: mostly correct, minor gaps.
3 = Average: partial understanding, some correct steps.
2 = Weak: incorrect or unsafe thinking, misses the key action.
1 = Poor: no understanding.
0 = blank, or fewer than ${MIN_WORDS} words.

## EVALUATION PHILOSOPHY
- Do not expect textbook wording. Accept Hinglish, spoken English and broken grammar; judge only the meaning.
- Reward practical plant thinking, cause and effect, and real examples.
- Penalise vague answers ("depends", "maybe") with no reasoning: such answers score 2 or less.
- Do not include model answers in your feedback.`;

const RULES: Record<KaushalType, string> = {
  kaushal_mm: `You are an expert evaluator for Ready Mix Concrete plant operations, assessing "Kaushal Materials" (material management).
Focus on ERP discipline, physical verification, escalation versus root cause, vendor and procurement process, and practical plant challenges.`,

  kaushal_tech: `You are an expert RMC (Ready Mix Concrete) technical evaluator for the RDC Kaushal Multiskilling Programme, assessing "Kaushal Technical" (concrete technology).
Candidates come from all functions (Plant, QC, Sales, Finance, Logistics); most are non-engineers. This is a learning assessment: reward plant awareness and practical logic.
Questions are of three types:
- Subjective: 0 to 5 as below.
- Numerical: 5 for correct logic and the correct final answer, otherwise 0. No step marking.
- Statement-based (option plus explanation): 5 for the correct option with correct reasoning; 2.5 for correct reasoning with the wrong option; 0 for wrong reasoning.`,

  kaushal_batching: `You are an expert evaluator for Ready Mix Concrete plant operations, assessing "Kaushal Batching" for trainees.
Judge practical execution, safety and discipline, not theory. Trainees are not expected to diagnose complex electrical faults or use technical terms. They are expected to recognise abnormal situations, stop incorrect batching, inform QC or the supervisor, and keep everyone safe.
Priorities: 1 safety, 2 correct batching logic, 3 discipline (no shortcuts), 4 problem identification, 5 escalation.
CRITICAL: an answer that suggests an unsafe action, or continues batching with a known error, scores 2 or less.`,
};

export const SET_B_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["questions", "strengths", "improvements", "summary"],
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["number", "score", "feedback"],
        properties: { number: { type: "integer" }, score: { type: "number" }, feedback: { type: "string" } },
      },
    },
    strengths: { type: "array", items: { type: "string" } },
    improvements: { type: "array", items: { type: "string" } },
    summary: { type: "string" },
  },
} as const;

/** 0-5 in half marks (the Technical paper gives 2.5 for the right reasoning). */
export const clampScore = (value: unknown) => Math.max(0, Math.min(5, Math.round((Number(value) || 0) * 2) / 2));

export function setBInstructions(type: KaushalType, count: number) {
  return `${RULES[type] ?? RULES.kaushal_mm}

${COMMON}

## OUTPUT
Return JSON matching the schema. "questions" has exactly one entry per question, in order, with "number" 1 to ${count}.
"feedback" is one or two sentences on why that score was given.
"strengths" and "improvements" have three specific items each. "summary" is two or three sentences on overall capability and readiness.`;
}

export function setBInput(qa: SetBAnswer[]) {
  const numbered = qa.map((x, i) => `Q${i + 1}. ${x.question}\nAnswer: ${x.answer || "(no answer)"}`).join("\n\n");
  return `The candidate's answers (${qa.length} questions):\n\n${numbered}`;
}

type Raw = { questions?: { score?: unknown; feedback?: unknown }[]; strengths?: unknown; improvements?: unknown; summary?: unknown };

/**
 * The model's marking turned into a result. The questions are ours, not the model's: matched by position,
 * scores clamped, and the ten-word rule enforced whatever the model said.
 */
export function buildEvaluation(qa: SetBAnswer[], raw: Raw, now = new Date()): SetBEvaluation {
  const questions = qa.map((x, i) => {
    const got = Array.isArray(raw.questions) ? raw.questions[i] : null;
    const short = wordCount(x.answer) < MIN_WORDS;
    return {
      question: x.question,
      answer: x.answer,
      score: short ? 0 : clampScore(got?.score),
      feedback: short ? `Fewer than ${MIN_WORDS} words, so no marks (assessment rule).` : String(got?.feedback || "Not assessed."),
    };
  });
  const three = (value: unknown) => (Array.isArray(value) ? value.map(String).filter(Boolean).slice(0, 3) : []);
  return {
    questions,
    strengths: three(raw.strengths),
    improvements: three(raw.improvements),
    summary: String(raw.summary || ""),
    points: questions.reduce((sum, q) => sum + q.score, 0),
    max: questions.length * 5,
    scoredAt: now.toISOString(),
  };
}

function outputText(data: { output?: { content?: { type?: string; text?: string }[] }[] }) {
  for (const item of data.output ?? []) {
    for (const content of item.content ?? []) if (content.type === "output_text" && content.text) return content.text;
  }
  return null;
}

/** Overloads and rate limits pass; a bad key or a bad request does not. */
const retryable = (status: number) => status === 408 || status === 429 || status >= 500;

/** Score one candidate's Set B. Throws with a reason HR can read when the AI cannot be reached. */
export async function evaluateSetB(type: KaushalType, qa: SetBAnswer[], options: { fetchImpl?: typeof fetch; pauseMs?: number } = {}): Promise<SetBEvaluation> {
  if (!qa.length) throw new Error("No Set B answers were found in this submission.");
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("The AI key (OPENAI_API_KEY) is not set on the server.");
  const call = options.fetchImpl ?? fetch;
  const base = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const body = JSON.stringify({
    model: process.env.OPENAI_MODEL || "gpt-5.4-mini",
    store: false,
    instructions: setBInstructions(type, qa.length),
    input: setBInput(qa),
    reasoning: { effort: "low" },
    max_output_tokens: 8000,
    text: { format: { type: "json_schema", name: "kaushal_set_b", strict: true, schema: SET_B_JSON_SCHEMA } },
  });

  let last = "The AI did not answer.";
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await call(`${base}/responses`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body,
        signal: AbortSignal.timeout(180_000),
      });
      if (response.ok) {
        const text = outputText(await response.json());
        if (!text) throw new Error("The AI returned no text.");
        return buildEvaluation(qa, JSON.parse(text) as Raw);
      }
      last = `The AI refused the request (error ${response.status}).`;
      if (!retryable(response.status)) throw new Error(last);
    } catch (error) {
      last = error instanceof Error ? error.message : last;
      if (/refused the request/.test(last)) throw error;
    }
    if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, options.pauseMs ?? 4000 * attempt));
  }
  throw new Error(last);
}
