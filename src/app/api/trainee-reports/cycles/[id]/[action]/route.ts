import { UserRole } from "@prisma/client";
import { after } from "next/server";
import { db } from "@/lib/db";
import { routeUserWithRole } from "@/lib/route-auth";
import { claimCycle, remindSupervisors, remindTrainees, runCycleEvaluation, sendInvites, sendResultsForCycle } from "@/lib/trainee-report-engine";
import { insertPeople, jsonError, resolvePeople, summaryWorkbook } from "@/lib/trainee-report-service";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; action: string }> };

/** The Excel summary of a cycle. */
export async function GET(_request: Request, { params }: Context) {
  if (!await routeUserWithRole(UserRole.ADMIN)) return jsonError("Not allowed.", 403);
  const { id, action } = await params;
  if (action !== "summary.xlsx") return jsonError("Not found.", 404);
  return (await summaryWorkbook(id)) ?? jsonError("Cycle not found.", 404);
}

/** Whole-cycle actions: add trainees, evaluate now, remind, send results. */
export async function POST(request: Request, { params }: Context) {
  const user = await routeUserWithRole(UserRole.ADMIN);
  if (!user) return jsonError("Not allowed.", 403);
  const { id, action } = await params;
  const cycle = await db.reportCycle.findUnique({ where: { id } });
  if (!cycle) return jsonError("Cycle not found.", 404);
  const body = await request.json().catch(() => ({})) as { trainees?: { code?: string }[]; who?: string; include_unrated?: boolean };

  if (action === "trainees") {
    if (cycle.status !== "collecting") return jsonError("Trainees can be added only before the reports are evaluated.", 400);
    const existing = new Set((await db.reportAssignment.findMany({ where: { cycleId: id }, select: { traineeCode: true } })).map((r) => r.traineeCode));
    const dupes = (body.trainees ?? []).filter((t) => t?.code && existing.has(t.code)).map((t) => t.code);
    if (dupes.length) return jsonError(`Already in this cycle: ${dupes.join(", ")}.`, 400);
    const resolved = await resolvePeople(body.trainees).catch((error) => ({ error: error instanceof Error ? error.message : "The employee master did not answer." }));
    if ("error" in resolved) return jsonError(resolved.error, 400);
    const codes = resolved.rows.map((r) => r.e.employee_code);
    await db.$transaction((tx) => insertPeople(tx, id, resolved.rows));
    const added = await db.reportAssignment.findMany({ where: { cycleId: id, traineeCode: { in: codes } }, select: { id: true } });
    after(() => sendInvites(id, { onlyIds: added.map((a) => a.id) }));
    return Response.json({ added: added.length });
  }

  if (action === "evaluate") {
    if (cycle.status === "reviewing") return jsonError("Already evaluated.", 400);
    const claimed = await claimCycle(id);
    if (!claimed) return jsonError("An evaluation is already running for this cycle.", 400);
    after(() => runCycleEvaluation(claimed));
    return Response.json({ ok: true });
  }

  if (action === "remind") {
    if (body.who === "trainees") return Response.json(await remindTrainees(id));
    if (body.who === "supervisors") return Response.json(await remindSupervisors(id, { cc: user.email }));
    return jsonError("Remind trainees or supervisors?", 400);
  }

  if (action === "send-results") {
    const includeUnrated = Boolean(body.include_unrated);
    const queued = await db.reportAssignment.count({
      where: { cycleId: id, evalStatus: "done", resultsSentAt: null, ...(includeUnrated ? {} : { supervisorRating: { not: null } }) },
    });
    if (!queued) return jsonError("Nobody is waiting for results.", 400);
    after(() => sendResultsForCycle(id, { includeUnrated }));
    return Response.json({ queued });
  }

  return jsonError("Not found.", 404);
}
