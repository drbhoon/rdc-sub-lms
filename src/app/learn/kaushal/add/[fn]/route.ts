import { revalidatePath } from "next/cache";
import { withBase } from "@/lib/base-path";
import { addKaushalCourses, isAddTarget } from "@/lib/kaushal-self-enrol";
import { loginUrl } from "@/lib/next-path";
import { currentUser, needsPhoto } from "@/lib/session";

/**
 * The "Add Kaushal …" links in the Kaushal e-mails (Dr Bhoon, 2027-01-01): add the course straight after sign-in,
 * with no second press. Signed out, the path goes through the login and comes back here. Only the person's own open
 * courses can be added, so a link opened twice, or by someone else signed in, adds nothing it should not.
 */
/** A redirect from a route handler does not add the /lms base path, so it is added here; a relative Location keeps
 *  the browser on the host it came in on (hr.rdcc.ai behind nginx). */
const go = (path: string) => new Response(null, { status: 303, headers: { Location: withBase(path), "Cache-Control": "no-store" } });

export async function GET(_request: Request, { params }: { params: Promise<{ fn: string }> }) {
  const { fn } = await params;
  const user = await currentUser();
  if (!user) return go(loginUrl(`/learn/kaushal/add/${encodeURIComponent(fn)}`));
  // The compulsory photo comes first; the link in the e-mail still works afterwards.
  if (needsPhoto(user)) return go("/photo");
  if (user.viewingAs || !user.employeeId || !isAddTarget(fn)) return go("/learn/kaushal");
  const result = await addKaushalCourses(user.employeeId, user.id, fn);
  revalidatePath("/learn/kaushal");
  revalidatePath("/learn/courses");
  return go(result.ok ? `/learn/kaushal?added=${result.added.join("-")}` : `/learn/kaushal?added=none&asked=${fn}`);
}
