import { UserRole } from "@prisma/client";
import { after } from "next/server";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { masterConfigured } from "@/lib/master";
import { routeUserWithRole } from "@/lib/route-auth";
import { sendInvites } from "@/lib/trainee-report-engine";
import { endOfDayIst, isTrack } from "@/lib/trainee-report-rules";
import { insertPeople, jsonError, listCycles, resolvePeople } from "@/lib/trainee-report-service";

export const runtime = "nodejs";

export async function GET(request: Request) {
  if (!await routeUserWithRole(UserRole.ADMIN)) return jsonError("Not allowed.", 403);
  return Response.json(await listCycles(new URL(request.url).searchParams.get("track")));
}

/** Starts a cycle: the month, the two last dates and the trainees (codes only; names and e-mails come from the master). */
export async function POST(request: Request) {
  const user = await routeUserWithRole(UserRole.ADMIN);
  if (!user) return jsonError("Not allowed.", 403);
  const body = await request.json().catch(() => null) as { track?: string; period_label?: string; submit_by?: string; review_by?: string; trainees?: unknown } | null;
  if (!body || !isTrack(body.track)) return jsonError("Choose Operations or Sales.", 400);
  const period = String(body.period_label ?? "").trim().slice(0, 60);
  if (!period) return jsonError('Name the month the reports cover, e.g. "September 2026".', 400);
  const submitBy = endOfDayIst(body.submit_by);
  const reviewBy = endOfDayIst(body.review_by);
  if (!submitBy) return jsonError("Choose the last date for trainees to upload.", 400);
  if (!reviewBy) return jsonError("Choose the last date for supervisors to rate.", 400);
  if (submitBy < new Date()) return jsonError("The last date for trainees is already past.", 400);
  if (reviewBy <= submitBy) return jsonError("The supervisors' date must be after the trainees' date.", 400);
  if (!masterConfigured()) return jsonError("The employee master is not configured.", 503);

  const resolved = await resolvePeople(body.trainees).catch((error) => ({ error: error instanceof Error ? error.message : "The employee master did not answer." }));
  if ("error" in resolved) return jsonError(resolved.error, 400);

  const cycle = await db.$transaction(async (tx) => {
    const created = await tx.reportCycle.create({ data: { track: body.track!, periodLabel: period, submitBy, reviewBy, createdBy: user.email } });
    await insertPeople(tx, created.id, resolved.rows);
    return created;
  });
  await audit(user.id, "TRAINEE_REPORT_CYCLE_CREATED", "ReportCycle", cycle.id, { track: cycle.track, period, trainees: resolved.rows.length });
  after(() => sendInvites(cycle.id));
  return Response.json({ id: cycle.id, trainees: resolved.rows.length });
}
