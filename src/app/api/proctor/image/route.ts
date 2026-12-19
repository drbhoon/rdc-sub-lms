import { listRefs, proctorConfigured, proctorImage, ProctorError } from "@/lib/proctor";
import { currentUser, hasRole } from "@/lib/session";

/**
 * Face images, never linked straight to the proctor service: each one is fetched here for a named viewer, who
 * must be allowed to see it, and the service logs the view.
 *   ?ref=<id>    a test photo: the person themself, the manager asked to approve it, or an LMS admin
 *   ?frame=<id>  a photo taken during a test: LMS admins only
 */
export const runtime = "nodejs";

export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return new Response("Signed out", { status: 401 });
  if (!proctorConfigured()) return new Response("Not set up", { status: 503 });
  const url = new URL(request.url);
  const refId = url.searchParams.get("ref");
  const frameId = url.searchParams.get("frame");
  // Not while an administrator looks at someone else's account: the service logs each view by the viewer's
  // e-mail, and in that mode the e-mail on hand is the learner's.
  if (user.viewingAs) return new Response("Not while viewing as someone", { status: 403 });
  const admin = hasRole(user, "ADMIN");
  const viewer = user.email.toLowerCase();

  try {
    let bytes: ArrayBuffer;
    if (refId && /^[0-9a-f-]{36}$/i.test(refId)) {
      const [ref] = await listRefs({ id: refId });
      if (!ref) return new Response("Not found", { status: 404 });
      const own = Boolean(user.employee && ref.person_id === user.employee.employeeCode);
      const approver = Boolean(ref.approver_email && ref.approver_email === user.email.toLowerCase());
      if (!(admin || own || approver)) return new Response("Not allowed", { status: 403 });
      bytes = await proctorImage("ref", refId, viewer);
    } else if (frameId && /^\d{1,18}$/.test(frameId)) {
      if (!admin) return new Response("Not allowed", { status: 403 });
      bytes = await proctorImage("frame", frameId, viewer);
    } else {
      return new Response("Bad request", { status: 400 });
    }
    return new Response(bytes, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store" } });
  } catch (error) {
    const status = error instanceof ProctorError ? error.status : 502;
    return new Response("Not available", { status: status === 404 ? 404 : 502 });
  }
}
