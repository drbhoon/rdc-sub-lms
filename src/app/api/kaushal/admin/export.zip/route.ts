import { filtersFrom, resultsZip } from "@/lib/kaushal-results";
import { hasEffectiveRole } from "@/lib/roles";
import { currentUser } from "@/lib/session";

export const runtime = "nodejs";

/** Every finished Kaushal result as its own PDF, in one ZIP, for HR. */
export async function GET(request: Request) {
  const user = await currentUser();
  if (!user || !hasEffectiveRole(user, "ADMIN")) return new Response("Forbidden", { status: 403 });
  const filters = filtersFrom(new URL(request.url).searchParams);
  if (!filters) return new Response("Which Kaushal assessment?", { status: 400 });
  return (await resultsZip(filters)) ?? new Response("No finished assessments in this range.", { status: 404 });
}
