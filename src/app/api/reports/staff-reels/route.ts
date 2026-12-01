import ExcelJS from "exceljs";
import { UserRole } from "@prisma/client";
import { autoFit, styleHeader, workbookResponse } from "@/lib/excel-response";
import { getReportPeriod } from "@/lib/report-period";
import { routeUserWithRole } from "@/lib/route-auth";
import { loadStaffReelReport } from "@/lib/staff-reel-report";

export const runtime = "nodejs";

/** The staff reels report as Excel: every reel sent in the period, and a summary by person. Administrators only. */
export async function GET(request: Request) {
  if (!await routeUserWithRole(UserRole.ADMIN)) return new Response("Forbidden", { status: 403 });
  const params = Object.fromEntries(new URL(request.url).searchParams.entries());
  const period = getReportPeriod(params);
  const { rows, people } = await loadStaffReelReport(period);

  const workbook = new ExcelJS.Workbook();
  const summary = workbook.addWorksheet("Summary");
  summary.addRows([
    ["Staff reels report"],
    ["Period", period.label],
    ["Reels sent", rows.length],
    ["Live", rows.filter((row) => row.status === "Live").length],
    ["Waiting", rows.filter((row) => row.status === "Waiting").length],
    ["Not approved", rows.filter((row) => row.status === "Not approved").length],
    ["Removed", rows.filter((row) => row.status === "Removed").length],
    ["Likes", rows.reduce((sum, row) => sum + row.likes, 0)],
    ["Prerna Stars earned", rows.reduce((sum, row) => sum + row.starsSent + row.starsWaiting, 0)],
  ]);
  summary.getRow(1).font = { bold: true, size: 14 };
  summary.getColumn(1).width = 24;
  summary.getColumn(2).width = 28;

  const sheet = workbook.addWorksheet("Reels");
  sheet.addRow(["Sent", "Month", "Employee code", "Employee", "Company", "Designation", "Title", "Status", "Rating (out of 10)", "Likes",
    "Stars delivered", "Stars waiting", "Seconds", "Approved on", "Decided by", "Reason not approved", "Removed on", "Removed by"]);
  styleHeader(sheet.getRow(1));
  for (const row of rows) {
    sheet.addRow([row.sentAt, row.month, row.employeeCode, row.employeeName, row.company, row.designation, row.title, row.status,
      row.rating ?? "", row.likes, row.starsSent, row.starsWaiting, row.seconds, row.approvedAt ?? "", row.reviewedBy, row.reason, row.removedAt ?? "", row.removedBy]);
  }
  autoFit(sheet);
  sheet.views = [{ state: "frozen", ySplit: 1 }];

  const peopleSheet = workbook.addWorksheet("By employee");
  peopleSheet.addRow(["Employee code", "Employee", "Company", "Reels sent", "Approved", "Not approved", "Removed", "Likes", "Stars earned"]);
  styleHeader(peopleSheet.getRow(1));
  for (const person of people) {
    peopleSheet.addRow([person.employeeCode, person.employeeName, person.company, person.sent, person.approved, person.notApproved, person.removed, person.likes, person.stars]);
  }
  autoFit(peopleSheet);
  peopleSheet.views = [{ state: "frozen", ySplit: 1 }];

  return workbookResponse(workbook, `RDC-staff-reels-${period.fromInput}-to-${period.toInput}.xlsx`);
}
