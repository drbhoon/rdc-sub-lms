import { UserRole } from "@prisma/client";
import { after } from "next/server";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { fetchMasterByCodes } from "@/lib/master";
import { routeUserWithRole } from "@/lib/route-auth";
import { notifySupervisors } from "@/lib/trainee-report-engine";
import { jsonError, newToken } from "@/lib/trainee-report-service";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; aid: string }> };

const find = async ({ params }: Context) => {
  const { id, aid } = await params;
  return db.reportAssignment.findFirst({ where: { id: aid, cycleId: id } });
};

/** Change this trainee's supervisor (their rating, if any, is cleared) or HR SPOC (a name on the report, nothing more). */
export async function PATCH(request: Request, context: Context) {
  const user = await routeUserWithRole(UserRole.ADMIN);
  if (!user) return jsonError("Not allowed.", 403);
  const a = await find(context);
  if (!a) return jsonError("Trainee not found in this cycle.", 404);
  const body = await request.json().catch(() => ({})) as { supervisor_code?: string; hr_spoc_code?: string };

  try {
    if (body.hr_spoc_code !== undefined) {
      const spoc = String(body.hr_spoc_code || "");
      if (!spoc) return jsonError("Choose an HR SPOC.", 400);
      if (spoc === a.traineeCode) return jsonError("A trainee cannot be their own HR SPOC.", 400);
      const h = (await fetchMasterByCodes([spoc])).get(spoc);
      if (!h) return jsonError(`${spoc} is not in the employee master.`, 400);
      await db.reportAssignment.update({ where: { id: a.id }, data: { hrSpocCode: h.employee_code, hrSpocName: h.employee_name, hrSpocEmail: h.official_email_id?.toLowerCase() ?? null } });
      await audit(user.id, "TRAINEE_REPORT_HR_SPOC_CHANGED", "ReportAssignment", a.id, { trainee: `${a.traineeName} (${a.traineeCode})`, hrSpoc: h.employee_name });
      return Response.json({ ok: true });
    }

    const code = String(body.supervisor_code || "");
    if (!code) return jsonError("Choose a supervisor.", 400);
    if (code === a.traineeCode) return jsonError("A trainee cannot supervise themselves.", 400);
    const s = (await fetchMasterByCodes([code])).get(code);
    if (!s) return jsonError(`${code} is not in the employee master.`, 400);
    if (!s.official_email_id) return jsonError(`${s.employee_name} has no e-mail in the master.`, 400);
    const email = s.official_email_id.toLowerCase();
    await db.reportSupervisor.upsert({
      where: { cycleId_supervisorCode: { cycleId: a.cycleId, supervisorCode: s.employee_code } },
      create: { cycleId: a.cycleId, supervisorCode: s.employee_code, supervisorName: s.employee_name, supervisorEmail: email, token: newToken() },
      update: {},
    });
    await db.reportAssignment.update({
      where: { id: a.id },
      data: { supervisorCode: s.employee_code, supervisorName: s.employee_name, supervisorEmail: email, supervisorRating: null, supervisorComments: null, reviewedAt: null },
    });
    await audit(user.id, "TRAINEE_REPORT_SUPERVISOR_CHANGED", "ReportAssignment", a.id, { trainee: `${a.traineeName} (${a.traineeCode})`, supervisor: s.employee_name });
    // If the reports are already out for review, the new supervisor hears now.
    after(() => notifySupervisors(a.cycleId));
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "The employee master did not answer.", 502);
  }
}

export async function DELETE(_request: Request, context: Context) {
  const user = await routeUserWithRole(UserRole.ADMIN);
  if (!user) return jsonError("Not allowed.", 403);
  const a = await find(context);
  if (!a) return jsonError("Trainee not found in this cycle.", 404);
  await db.reportAssignment.delete({ where: { id: a.id } });
  await audit(user.id, "TRAINEE_REPORT_TRAINEE_REMOVED", "ReportAssignment", a.id, { trainee: `${a.traineeName} (${a.traineeCode})`, cycleId: a.cycleId });
  return Response.json({ ok: true });
}
