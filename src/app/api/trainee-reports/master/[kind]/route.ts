import { UserRole } from "@prisma/client";
import { fetchMasterFilterOptions, fetchMasterFiltered, masterConfigured } from "@/lib/master";
import { routeUserWithRole } from "@/lib/route-auth";
import { jsonError } from "@/lib/trainee-report-service";

export const runtime = "nodejs";

/** The employee master through this app, for the report builder: filter lists, and people matching the /master filters. */
export async function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  if (!await routeUserWithRole(UserRole.ADMIN)) return jsonError("Not allowed.", 403);
  if (!masterConfigured()) return jsonError("The employee master is not configured.", 503);
  const { kind } = await params;
  try {
    if (kind === "filter-options") return Response.json(await fetchMasterFilterOptions());
    if (kind === "employees") {
      const employees = await fetchMasterFiltered(new URL(request.url).searchParams, true);
      return Response.json({ count: employees.length, employees });
    }
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "The employee master did not answer.", 502);
  }
  return jsonError("Not found.", 404);
}
