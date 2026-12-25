import { revalidatePath } from "next/cache";
import { saveDraft, settleStopped, submitAttempt } from "@/lib/assessment-attempts";
import { readDraft } from "@/lib/assessment-draft";
import { db } from "@/lib/db";
import { finishSession, proctorConfigured } from "@/lib/proctor";
import { STOPPED_MESSAGE } from "@/lib/proctor-stopped";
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
  return { attemptId, employeeId: user.employeeId, person: { code: user.employee?.employeeCode ?? user.employeeId, name: user.employee?.name ?? user.email, email: user.email }, answers: readDraft(body.answers) };
}

export async function PUT(request: Request, context: { params: Promise<{ attemptId: string }> }) {
  const input = await read(request, context);
  if (input.refusal) return input.refusal;
  const outcome = await saveDraft(input.attemptId, input.employeeId, input.answers);
  if (outcome === "missing") return json({ message: "Assessment attempt not found." }, 404);
  // `submitted` makes the page load again, which then shows the test as it is: over.
  if (outcome === "stopped") return json({ message: STOPPED_MESSAGE, submitted: true }, 409);
  if (outcome === "submitted") return json({ message: "This attempt has already been submitted.", submitted: true }, 409);
  return json({ saved: true });
}

export async function POST(request: Request, context: { params: Promise<{ attemptId: string }> }) {
  const input = await read(request, context);
  if (input.refusal) return input.refusal;
  await settleStopped([input.attemptId]);
  const outcome = await submitAttempt(input.attemptId, input.employeeId, input.answers);
  if (outcome === "stopped") return json({ message: STOPPED_MESSAGE, submitted: true }, 409);
  if (!outcome) return json({ message: "Assessment attempt not found." }, 404);
  revalidatePath(`/learn/courses/${outcome.courseId}`);
  // A proctored attempt's session ends with it (does nothing if it was not proctored, or is already over).
  if (proctorConfigured()) {
    const attempt = await db.assessmentAttempt.findUnique({ where: { id: input.attemptId }, select: { id: true, startedAt: true, assessment: { select: { id: true, title: true } } } });
    if (attempt) await finishSession({ ...attempt, person: input.person });
  }
  const message = outcome.already ? "This attempt has already been submitted." : outcome.passed ? `Passed with ${outcome.scorePercent}%.` : `Submitted with ${outcome.scorePercent}%.`;
  return json({ message, scorePercent: outcome.scorePercent, passed: outcome.passed });
}
