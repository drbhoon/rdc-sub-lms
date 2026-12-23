import { UserRole } from "@prisma/client";
import { after } from "next/server";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { routeUserWithRole } from "@/lib/route-auth";
import { processLate, remindSupervisor, sendTraineeInviteFor, traineeLink } from "@/lib/trainee-report-engine";
import { endOfDayIst } from "@/lib/trainee-report-rules";
import { jsonError, readUpload, storeUpload } from "@/lib/trainee-report-service";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; aid: string; action: string }> };

async function load({ params }: Context) {
  const { id, aid } = await params;
  const a = await db.reportAssignment.findFirst({ where: { id: aid, cycleId: id } });
  return a ? { a, cycle: await db.reportCycle.findUnique({ where: { id } }) } : null;
}

/** The trainee's upload link, for HR to paste into WhatsApp or a mail of their own. Fetched on demand so the links are not all sitting in the page. */
export async function GET(_request: Request, context: Context) {
  if (!await routeUserWithRole(UserRole.ADMIN)) return jsonError("Not allowed.", 403);
  if ((await context.params).action !== "link") return jsonError("Not found.", 404);
  const found = await load(context);
  if (!found) return jsonError("Trainee not found in this cycle.", 404);
  return Response.json({ link: traineeLink(found.a.token) });
}

export async function POST(request: Request, context: Context) {
  const user = await routeUserWithRole(UserRole.ADMIN);
  if (!user) return jsonError("Not allowed.", 403);
  const { action } = await context.params;
  const found = await load(context);
  if (!found?.cycle) return jsonError("Trainee not found in this cycle.", 404);
  const { a, cycle } = found;
  const trainee = `${a.traineeName} (${a.traineeCode})`;

  if (action === "upload") {
    const read = await readUpload(request);
    if ("error" in read) return jsonError(read.error, 400);
    await storeUpload(a, read.file, `hr:${user.email}`);
    after(() => processLate(a.id));
    await audit(user.id, "TRAINEE_REPORT_UPLOADED_BY_HR", "ReportAssignment", a.id, { trainee });
    return Response.json({ ok: true });
  }

  if (action === "reopen") {
    const body = await request.json().catch(() => ({})) as { until?: string; notify?: boolean };
    const until = endOfDayIst(body.until);
    if (!until || until < new Date()) return jsonError("Choose a date from today onwards.", 400);
    await db.reportAssignment.update({ where: { id: a.id }, data: { reopenUntil: until } });
    const mailed = body.notify === false ? null : await sendTraineeInviteFor({ ...a, reopenUntil: until }, cycle, "reopen");
    await audit(user.id, "TRAINEE_REPORT_REOPENED", "ReportAssignment", a.id, { trainee, until: until.toISOString() });
    return Response.json({ ok: true, mailed });
  }

  if (action === "resend-invite") {
    const mailed = await sendTraineeInviteFor(a, cycle, "invite");
    if (mailed.ok) await audit(user.id, "TRAINEE_REPORT_INVITE_RESENT", "ReportAssignment", a.id, { trainee });
    return mailed.ok ? Response.json({ ok: true }) : jsonError(mailed.error, 502);
  }

  // Reminds this row's supervisor only. Their mail lists all of their reports still unrated in the cycle, since one link covers them all.
  if (action === "remind-supervisor") {
    if (cycle.status !== "reviewing") return jsonError("Supervisors are not rating this cycle yet.", 400);
    const out = await remindSupervisor(cycle.id, a.supervisorCode, { cc: user.email });
    if (out.sent) await audit(user.id, "TRAINEE_REPORT_SUPERVISOR_REMINDED", "ReportAssignment", a.id, { trainee, supervisor: a.supervisorName });
    return out.sent ? Response.json(out) : jsonError(out.error, 400);
  }

  if (action === "re-evaluate") {
    if (!a.submittedAt) return jsonError("Nothing has been uploaded yet.", 400);
    if (cycle.status !== "reviewing") return jsonError("The cycle has not been evaluated yet.", 400);
    await db.reportAssignment.update({ where: { id: a.id }, data: { evalStatus: "pending", evalError: null } });
    after(() => processLate(a.id));
    await audit(user.id, "TRAINEE_REPORT_RE_EVALUATED", "ReportAssignment", a.id, { trainee });
    return Response.json({ ok: true });
  }

  return jsonError("Not found.", 404);
}
