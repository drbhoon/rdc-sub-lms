import { startKaushalAttempt } from "@/lib/kaushal-attempts";
import { currentUser } from "@/lib/session";

/** A learner opens (or picks up again) their Kaushal certification sitting. A fixed address, so a page open across a release still works. */
export const runtime = "nodejs";

export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ message: "You have been signed out. Please sign in again." }, { status: 401 });
  if (user.viewingAs) return Response.json({ message: "You are viewing another person's account, so nothing can be started." }, { status: 403 });
  if (!user.employeeId) return Response.json({ message: "Learner profile required." }, { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return Response.json({ message: "The request could not be read." }, { status: 415 });
  const body = await request.json().catch(() => null) as { courseId?: unknown } | null;
  if (!body || typeof body.courseId !== "string") return Response.json({ message: "Which course?" }, { status: 400 });
  const outcome = await startKaushalAttempt(user.employeeId, body.courseId);
  if ("error" in outcome) return Response.json({ message: outcome.error }, { status: 409 });
  return Response.json({ attemptId: outcome.attemptId });
}
