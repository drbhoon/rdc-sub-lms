import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { readDraft } from "@/lib/assessment-draft";
import {
  mayContinue, readTextDraft, saveSetADraft, saveSetBDraft, scoreSetB, setBRemaining, startSetB, submitSetA, submitSetB,
} from "@/lib/kaushal-attempts";
import { currentUser } from "@/lib/session";
import { db } from "@/lib/db";

/**
 * A Kaushal test in progress talks to the server here, at fixed addresses (a Server Action's address changes
 * with every release, which is what once wiped learners' answers).
 *
 *   PUT  { set: "A" | "B", answers }   keep the answers picked so far
 *   POST { action: "submitA" | "startB" | "submitB", answers? }   move the sitting on
 */
export const runtime = "nodejs";

const json = (body: object, status = 200) => Response.json(body, { status });

async function read(request: Request) {
  const user = await currentUser();
  if (!user) return { refusal: json({ message: "You have been signed out. Your answers are safe on this device: sign in again in a new tab, then come back to this page." }, 401) };
  if (user.viewingAs) return { refusal: json({ message: "You are viewing another person's account, so nothing can be saved." }, 403) };
  if (!user.employeeId) return { refusal: json({ message: "Learner profile required." }, 403) };
  // Only JSON: a form on another site cannot send it.
  if (!request.headers.get("content-type")?.startsWith("application/json")) return { refusal: json({ message: "Answers could not be read." }, 415) };
  const body = await request.json().catch(() => null) as { set?: unknown; action?: unknown; answers?: unknown } | null;
  if (!body) return { refusal: json({ message: "Your answers did not arrive complete. Please try again." }, 400) };
  return { employeeId: user.employeeId, body };
}

const STEP = "This step is not open any more. Reload the page to carry on.";

export async function PUT(request: Request, context: { params: Promise<{ attemptId: string }> }) {
  const input = await read(request);
  if (input.refusal) return input.refusal;
  const { attemptId } = await context.params;
  const outcome = input.body.set === "B"
    ? await saveSetBDraft(attemptId, input.employeeId, readTextDraft(input.body.answers))
    : await saveSetADraft(attemptId, input.employeeId, readDraft(input.body.answers));
  if (outcome === "missing") return json({ message: "Assessment attempt not found." }, 404);
  if (outcome === "submitted") return json({ message: "This part has already been submitted.", submitted: true }, 409);
  if (outcome === "wrong_step") return json({ message: STEP, submitted: true }, 409);
  return json({ saved: true });
}

export async function POST(request: Request, context: { params: Promise<{ attemptId: string }> }) {
  const input = await read(request);
  if (input.refusal) return input.refusal;
  const { attemptId } = await context.params;
  const attempt = await db.kaushalAttempt.findFirst({ where: { id: attemptId, employeeId: input.employeeId }, select: { id: true, courseId: true, enrollmentId: true, setBStartedAt: true } });
  if (!attempt) return json({ message: "Assessment attempt not found." }, 404);
  const { courseId } = attempt;

  if (input.body.action === "submitA") {
    const outcome = await submitSetA(attemptId, input.employeeId, readDraft(input.body.answers));
    if (!outcome) return json({ message: STEP }, 409);
    if (courseId) revalidatePath(`/learn/courses/${courseId}`);
    return json({ ...outcome, message: outcome.qualified ? "You have qualified for Set B." : "Your Set A marks do not qualify you for Set B. HR will allow you a retest." });
  }
  if (input.body.action === "startB") {
    // Set B is part of the same supervised sitting. Handing answers in is never blocked.
    if (!await mayContinue(attempt)) return json({ message: "Your supervised sitting has ended. Ask your administrator to schedule Set B with a supervisor." }, 409);
    const outcome = await startSetB(attemptId, input.employeeId);
    if (!outcome) return json({ message: STEP }, 409);
    // The clock is the server's: the browser is told how much is left, not trusted to keep its own count.
    return json({ questions: outcome.questions, startedAt: outcome.startedAt.toISOString(), remainingSeconds: setBRemaining(outcome.startedAt) });
  }
  if (input.body.action === "submitB") {
    const outcome = await submitSetB(attemptId, input.employeeId, readTextDraft(input.body.answers));
    if (!outcome) return json({ message: STEP }, 409);
    // Scoring takes up to a minute: after the answer has gone back. The worker picks it up if this process dies.
    if (!outcome.already) after(() => scoreSetB(attemptId));
    if (courseId) revalidatePath(`/learn/courses/${courseId}`);
    return json({ submitted: true, message: "Your answers have been submitted." });
  }
  return json({ message: "Unknown step." }, 400);
}
