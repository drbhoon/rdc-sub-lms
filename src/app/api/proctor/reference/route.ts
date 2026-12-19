import { audit } from "@/lib/audit";
import { approverEmailFor, createRef, listRefs, ProctorError, proctorConfigured, REF_ISSUE_WORDS } from "@/lib/proctor";
import { currentUser } from "@/lib/session";

/**
 * A learner's test photo (the face proctored tests compare against). Taken live by the proctor script; this
 * route adds who the person is and who approves it (their reporting manager), and hands it to the service.
 */
export const runtime = "nodejs";

const MAX_IMAGE_CHARS = 2_000_000;

function json(body: object, status = 200) {
  return Response.json(body, { status });
}

export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return json({ message: "You have been signed out. Sign in again and retry." }, 401);
  if (user.viewingAs) return json({ message: "You are viewing another person's account, so nothing can be saved." }, 403);
  if (!user.employee) return json({ message: "Only an employee can add a test photo." }, 403);
  if (!proctorConfigured()) return json({ message: "Proctoring is not set up on this server yet." }, 503);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return json({ message: "The photo could not be read." }, 415);
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const images = { straight: body?.straight, turn_a: body?.turn_a, turn_b: body?.turn_b };
  if (!Object.values(images).every((v) => typeof v === "string" && v.startsWith("data:image/jpeg;base64,") && v.length < MAX_IMAGE_CHARS)) {
    return json({ message: "The photo did not arrive complete. Please try again." }, 400);
  }

  const code = user.employee.employeeCode;
  // One photo waiting at a time is enough; a new one replaces it (the service does that).
  const approverEmail = await approverEmailFor(code);
  try {
    const saved = await createRef(
      { code, name: user.employee.name, email: user.email, approverEmail: approverEmail === user.email.toLowerCase() ? null : approverEmail },
      images as { straight: string; turn_a: string; turn_b: string },
    );
    await audit(user.id, "PROCTOR_PHOTO_ADDED", "ProctorRef", saved.id, { approverEmail, possibleDuplicates: saved.duplicates.length });
    const waitingOn = approverEmail ? `your reporting manager (${approverEmail})` : "an LMS administrator";
    return json({ ok: true, message: `Saved. It is now waiting for ${waitingOn} to approve it.` });
  } catch (error) {
    if (error instanceof ProctorError && error.status === 422) {
      const issues = ((error.body as { issues?: string[] } | null)?.issues ?? []);
      return json({ message: issues.map((issue) => REF_ISSUE_WORDS[issue] ?? issue).join(" ") || "The photo was not usable. Please try again." }, 422);
    }
    console.error("[proctor] saving a test photo failed:", error instanceof Error ? error.message : error);
    return json({ message: "The photo could not be saved just now. Please try again in a minute." }, 502);
  }
}

/** The signed-in person's own photos, newest first. */
export async function GET() {
  const user = await currentUser();
  if (!user?.employee) return json({ refs: [] });
  if (!proctorConfigured()) return json({ refs: [] });
  return json({ refs: await listRefs({ personId: user.employee.employeeCode, limit: 5 }) });
}
