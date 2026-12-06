/**
 * One call to the OpenAI Responses API, with files the model can read itself.
 *
 * Plain fetch, no SDK. Only relative imports and process.env, so the worker can use it as well as the web app.
 * OPENAI_BASE_URL is unset in every real deployment; it exists so a feature can be exercised locally against a stand-in.
 */

const base = () => String(process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
export const openAiModel = () => process.env.OPENAI_MODEL || "gpt-5.4-mini";

export type InputFile = { data: Uint8Array | Buffer; mime: string; filename?: string };

/** A file the model reads itself: a PDF as input_file, a picture as input_image. */
export function fileItem({ data, mime, filename = "report" }: InputFile) {
  const url = `data:${mime};base64,${Buffer.from(data).toString("base64")}`;
  if (mime.startsWith("image/")) return { type: "input_image", image_url: url };
  if (mime === "application/pdf") return { type: "input_file", filename: filename.endsWith(".pdf") ? filename : `${filename}.pdf`, file_data: url };
  throw new Error(`The AI cannot read ${mime} files directly.`);
}

/** Can fileItem() send this type? Anything else has to go as text. */
export const readableFile = (mime: string | null | undefined) => mime === "application/pdf" || String(mime ?? "").startsWith("image/");

/** A user turn made of a file and an instruction. */
export const fileInput = (file: InputFile, text: string) => [{ role: "user", content: [fileItem(file), { type: "input_text", text }] }];

function outputText(data: { output?: { content?: { type?: string; text?: string }[] }[] }) {
  for (const item of data?.output ?? []) {
    for (const content of item.content ?? []) if (content.type === "output_text" && content.text) return content.text;
  }
  return null;
}

/** Overloads and rate limits pass; a bad key or a bad request does not. */
const retryable = (status: number) => status === 408 || status === 429 || status >= 500;

type RespondOptions = {
  instructions: string;
  input: unknown;
  schema?: object;
  schemaName?: string;
  maxOutputTokens?: number;
  timeoutMs?: number;
  /** Pause before a retry is attempt × this; tests make it 0. */
  pauseMs?: number;
  fetchImpl?: typeof fetch;
};

/**
 * One call, tried up to three times. Returns the reply text, or the parsed object when a schema was given.
 * Throws with a reason HR can read.
 */
export async function respond(options: RespondOptions & { schema: object }): Promise<Record<string, unknown>>;
export async function respond(options: RespondOptions & { schema?: undefined }): Promise<string>;
export async function respond(options: RespondOptions): Promise<string | Record<string, unknown>> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("The AI key (OPENAI_API_KEY) is not set on the server.");
  const call = options.fetchImpl ?? fetch;
  const body: Record<string, unknown> = {
    model: openAiModel(),
    store: false,
    instructions: options.instructions,
    input: options.input,
    reasoning: { effort: "low" },
    max_output_tokens: options.maxOutputTokens ?? 8000,
  };
  if (options.schema) body.text = { format: { type: "json_schema", name: options.schemaName ?? "result", strict: true, schema: options.schema } };
  const payload = JSON.stringify(body);
  const pause = (attempt: number) => new Promise((resolve) => setTimeout(resolve, attempt * (options.pauseMs ?? 4000)));

  let last = new Error("The AI did not answer.");
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    let response: Response;
    try {
      response = await call(`${base()}/responses`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
        body: payload,
        signal: AbortSignal.timeout(options.timeoutMs ?? 180_000),
      });
    } catch (error) {
      last = new Error(error instanceof Error && error.name === "TimeoutError" ? "The AI did not respond in time." : `Could not reach the AI: ${error instanceof Error ? error.message : "network error"}`);
      if (attempt < 3) await pause(attempt);
      continue;
    }
    if (!response.ok) {
      const failure = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      last = new Error(`The AI refused the request (error ${response.status}): ${String(failure?.error?.message || "unknown error").slice(0, 300)}`);
      if (retryable(response.status) && attempt < 3) { await pause(attempt); continue; }
      throw last;
    }
    const data = await response.json();
    const text = outputText(data);
    if (!text) throw new Error(data?.status === "incomplete" ? `The AI stopped before finishing (${data?.incomplete_details?.reason || "incomplete"}).` : "The AI returned no text.");
    if (!options.schema) return text;
    return JSON.parse(text.replace(/^\s*```(?:json)?/i, "").replace(/```\s*$/, "").trim()) as Record<string, unknown>;
  }
  throw last;
}
