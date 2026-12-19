import { revalidatePath } from "next/cache";
import { saveDraft, submitAttempt } from "@/lib/assessment-attempts";
import { readDraft } from "@/lib/assessment-draft";
import { finishSession } from "@/lib/proctor";
import { currentUser } from "@/lib/session";

/**
 * A test in progress talks to the server here: PUT saves the answers picked so far, POST submits.
 *
 * These are ordinary addresses on purpose. A Server Action's address changes with every release, so a
 * learner who opened their test before a deployment could not submit it afterwards, and the error page
 * that followed wiped their answers.
 */
export const runtime = "nodejs";

function json(body: object, status = 200) {
  return Response.json(body, { status });
}

async function read(request: Request, context: { params: Promise<{ attemptId: string }> }) {
  const user = await currentUser();
  if (!user) return { refusal: json({ message: "You have been signed out. Your answers are safe on this device: sign in again in a new tab, then come back to this page." }, 401) };
  if (user.viewingAs) return { refusal: json({ message: "You are viewing another person's account, so nothing can be saved." }, 403) };
  if (!user.employeeId) return { refusal: json({ message: "Learner profile required." }, 403) };
  // Only JSON: a form on another site cannot send it.
  if (!request.headers.get("content-type")?.startsWith("application/json")) return { refusal: json({ message: "Answers could not be read." }, 415) };
  const body = await request.json().catch(() => null) as { answers?: unknown } | null;
  if (!body) return { refusal: json({ message: "Your answers did not arrive complete. Please try again." }, 400) };
  const { attemptId } = await context.params;
  return { attemptId, employeeId: user.employeeId, answers: readDraft(body.answers) };
}

export async function PUT(request: Request, context: { params: Promise<{ attemptId: string }> }) {
  const input = await read(request, context);
  if (input.refusal) return input.refusal;
  const outcome = await saveDraft(input.attemptId, input.employeeId, input.answers);
  if (outcome === "missing") return json({ message: "Assessment attempt not found." }, 404);
  if (outcome === "submitted") return json({ message: "This attempt has already been submitted.", submitted: true }, 409);
  return json({ saved: true });
}

export async function POST(request: Request, context: { params: Promise<{ attemptId: string }> }) {
  const input = await read(request, context);
  if (input.refusal) return input.refusal;
  const outcome = await submitAttempt(input.attemptId, input.employeeId, input.answers);
  if (!outcome) return json({ message: "Assessment attempt not found." }, 404);
  revalidatePath(`/learn/courses/${outcome.courseId}`);
  // A proctored attempt's session ends with it (does nothing if it was not proctored).
  if (!outcome.already) await finishSession(input.attemptId);
  const message = outcome.already ? "This attempt has already been submitted." : outcome.passed ? `Passed with ${outcome.scorePercent}%.` : `Submitted with ${outcome.scorePercent}%.`;
  return json({ message, scorePercent: outcome.scorePercent, passed: outcome.passed });
}
