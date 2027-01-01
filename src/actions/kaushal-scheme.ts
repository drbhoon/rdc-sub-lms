"use server";

import { UserRole } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { FUNCTIONS, FUNCTION_NAME, barredWhy, parseColour } from "@/lib/kaushal-scheme";
import { loadKaushalCompanies } from "@/lib/kaushal-standing";
import { requireRole, requireUser } from "@/lib/session";
import { kaushalPlans, runKaushalAutomation } from "@/lib/kaushal-automation";
import { getField, readTabularFile } from "@/lib/tabular-import";
import { isKaushalIndexWorkbook, readKaushalIndex, type IndexSheet } from "@/lib/kaushal-index-import";
import ExcelJS from "exceljs";

type State = { message?: string };

function refresh() {
  revalidatePath("/admin/kaushal-members");
  revalidatePath("/admin/kaushal-index");
}

/** Super Admin: put someone into Kaushal, or take them out, with a reason. The only human step in the scheme. */
export async function setKaushalMembership(_: State, formData: FormData): Promise<State> {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const employeeId = String(formData.get("employeeId") ?? "");
  const included = formData.get("included") === "in";
  const reason = String(formData.get("reason") ?? "").trim().replace(/\s+/g, " ").slice(0, 300);
  if (reason.length < 5) return { message: "Give a reason (at least a few words)." };
  const employee = await db.employee.findUnique({ where: { id: employeeId }, select: { name: true, employeeCode: true, designation: true, masterRole: true, locationPlant: true } });
  if (!employee) return { message: "That employee was not found." };
  const barred = barredWhy({ designation: employee.designation, masterRole: employee.masterRole, location: employee.locationPlant });
  if (included && barred) return { message: `${employee.name} cannot be added. ${barred}.` };
  await db.kaushalOverride.upsert({
    where: { employeeId },
    create: { employeeId, included, reason, changedById: actor.id },
    update: { included, reason, changedById: actor.id, changedAt: new Date() },
  });
  await audit(actor.id, included ? "KAUSHAL_PERSON_ADDED" : "KAUSHAL_PERSON_REMOVED", "Employee", employeeId, { name: employee.name, employeeCode: employee.employeeCode, reason });
  refresh();
  return { message: `${employee.name} ${included ? "added to" : "taken out of"} Kaushal.` };
}

/** Super Admin: undo an add or remove, so the rules decide again. */
export async function clearKaushalOverride(formData: FormData) {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const employeeId = String(formData.get("employeeId") ?? "");
  const row = await db.kaushalOverride.findUnique({ where: { employeeId }, include: { employee: { select: { name: true, employeeCode: true } } } });
  if (!row) return;
  await db.kaushalOverride.delete({ where: { employeeId } });
  await audit(actor.id, "KAUSHAL_OVERRIDE_CLEARED", "Employee", employeeId, { name: row.employee.name, employeeCode: row.employee.employeeCode, was: row.included ? "added" : "removed" });
  refresh();
}

/**
 * The starting status file: Employee Code, then Batching, Materials and Technical as GREEN / YELLOW / RED. A blank
 * cell leaves that function as it is (nothing yet counts as Red). A later Kaushal test result replaces the file.
 */
export async function uploadKaushalStatus(_: State, formData: FormData): Promise<State> {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return { message: "Choose the status file (Excel or CSV)." };
  if (/\.xlsx$/i.test(file.name)) {
    const sheets = await readSheets(file).catch(() => null);
    if (sheets && isKaushalIndexWorkbook(sheets)) return saveKaushalIndex(actor.id, file.name, sheets);
  }
  let rows;
  try {
    rows = await readTabularFile(file);
  } catch (error) {
    return { message: error instanceof Error ? error.message : "The file could not be read." };
  }
  if (!rows.length) return { message: "The file has no rows." };
  const codes = rows.map((row) => getField(row, ["Employee Code", "Emp Code", "Code"]) ?? "").filter(Boolean);
  const employees = await db.employee.findMany({ where: { employeeCode: { in: codes } }, select: { id: true, employeeCode: true, name: true } });
  const byCode = new Map(employees.map((employee) => [employee.employeeCode.toUpperCase(), employee]));
  const unknown: string[] = [];
  const bad: string[] = [];
  const writes: { employeeId: string; function: string; colour: string }[] = [];
  rows.forEach((row, index) => {
    const code = getField(row, ["Employee Code", "Emp Code", "Code"]);
    if (!code) return;
    const employee = byCode.get(code.toUpperCase());
    if (!employee) { unknown.push(code); return; }
    for (const fn of FUNCTIONS) {
      const raw = getField(row, [FUNCTION_NAME[fn], fn === "materials" ? "Material" : fn === "technical" ? "Tech" : "Batch"]);
      if (!raw) continue;
      const colour = parseColour(raw);
      if (!colour) { bad.push(`row ${index + 2} ${FUNCTION_NAME[fn]}: "${raw}"`); continue; }
      writes.push({ employeeId: employee.id, function: fn, colour });
    }
  });
  if (bad.length) return { message: `Nothing was saved. Use GREEN, YELLOW or RED (or leave blank): ${bad.slice(0, 8).join("; ")}${bad.length > 8 ? ` and ${bad.length - 8} more` : ""}.` };
  const now = new Date();
  await db.$transaction(writes.map((write) => db.kaushalBaseline.upsert({
    where: { employeeId_function: { employeeId: write.employeeId, function: write.function } },
    create: { ...write, uploadedAt: now, uploadedById: actor.id },
    update: { colour: write.colour, uploadedAt: now, uploadedById: actor.id },
  })));
  const people = new Set(writes.map((write) => write.employeeId)).size;
  await audit(actor.id, "KAUSHAL_STATUS_UPLOADED", "KaushalBaseline", undefined, { file: file.name, people, colours: writes.length, unknownCodes: unknown.slice(0, 50) });
  refresh();
  return { message: `${writes.length} colours saved for ${people} people.${unknown.length ? ` ${unknown.length === 1 ? "1 code is" : `${unknown.length} codes are`} not in LMS and skipped: ${unknown.slice(0, 10).join(", ")}${unknown.length > 10 ? "..." : ""}.` : ""}` };
}

/** Every sheet of an .xlsx as rows of cell text, with whether the sheet is visible. Empty rows are skipped. */
async function readSheets(file: File): Promise<IndexSheet[]> {
  if (file.size > 10 * 1024 * 1024) throw new Error("Upload files must be under 10 MB.");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await file.arrayBuffer()) as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  return workbook.worksheets.map((sheet) => {
    const rows: string[][] = [];
    sheet.eachRow((row) => {
      const cells: string[] = [];
      for (let column = 1; column <= row.cellCount; column++) cells.push(row.getCell(column).text ?? "");
      rows.push(cells);
    });
    return { name: sheet.name, visible: sheet.state !== "hidden" && sheet.state !== "veryHidden", rows };
  });
}

/** HR's Kaushal Index workbook: the Viva Score colours of the visible sheets become starting colours. */
async function saveKaushalIndex(actorId: string, fileName: string, sheets: IndexSheet[]): Promise<State> {
  const read = readKaushalIndex(sheets);
  if (!read.sheetsRead.length) return { message: `Nothing was saved: the Viva Score sheets (${read.hiddenSkipped.join(", ")}) are hidden. Unhide the one to load and upload again.` };
  const employees = await db.employee.findMany({ where: { employeeCode: { in: read.people.map((person) => person.code) } }, select: { id: true, employeeCode: true } });
  const byCode = new Map(employees.map((employee) => [employee.employeeCode.toUpperCase(), employee.id]));
  const unknown = read.people.filter((person) => !byCode.has(person.code)).map((person) => person.code);
  const writes = read.people.flatMap((person) => {
    const employeeId = byCode.get(person.code);
    if (!employeeId) return [];
    return FUNCTIONS.flatMap((fn) => person.colours[fn] ? [{ employeeId, function: fn, colour: person.colours[fn]! }] : []);
  });
  const now = new Date();
  await db.$transaction(writes.map((write) => db.kaushalBaseline.upsert({
    where: { employeeId_function: { employeeId: write.employeeId, function: write.function } },
    create: { ...write, uploadedAt: now, uploadedById: actorId },
    update: { colour: write.colour, uploadedAt: now, uploadedById: actorId },
  })));
  const people = new Set(writes.map((write) => write.employeeId)).size;
  const untested = read.people.filter((person) => byCode.has(person.code) && !Object.keys(person.colours).length).length;
  await audit(actorId, "KAUSHAL_STATUS_UPLOADED", "KaushalBaseline", undefined, { file: fileName, format: "kaushal-index", sheets: read.sheetsRead, hiddenSkipped: read.hiddenSkipped, people, colours: writes.length, unknownCodes: unknown.slice(0, 50), conflicts: read.conflicts.slice(0, 50) });
  refresh();
  const parts = [`Kaushal Index workbook, sheet ${read.sheetsRead.join(", ")}: ${writes.length} colours saved for ${people} people.`];
  if (untested) parts.push(`${untested} people on it have no viva yet (they count as Red).`);
  if (unknown.length) parts.push(`${unknown.length} codes are not in LMS (probably left) and were skipped: ${unknown.slice(0, 10).join(", ")}${unknown.length > 10 ? "..." : ""}.`);
  if (read.conflicts.length) parts.push(`${read.conflicts.length} people appear on two sheets with different scores; the better colour was kept.`);
  if (read.hiddenSkipped.length) parts.push(`Hidden sheets not read: ${read.hiddenSkipped.join(", ")}.`);
  return { message: parts.join(" ") };
}

/** Super Admin: which companies' plants are in Kaushal (RDC plants only). */
export async function saveKaushalCompanies(_: State, formData: FormData): Promise<State> {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const { all } = await loadKaushalCompanies();
  const companies = formData.getAll("company").map(String).filter((name) => all.includes(name));
  if (!companies.length) return { message: "Tick at least one company." };
  await db.kaushalSettings.upsert({
    where: { id: "default" },
    create: { id: "default", companies, updatedById: actor.id },
    update: { companies, updatedById: actor.id },
  });
  await audit(actor.id, "KAUSHAL_COMPANIES_SAVED", "KaushalSettings", "default", { companies });
  refresh();
  return { message: "Saved." };
}

/** Super Admin: switch the Kaushal automation on or off. */
export async function setKaushalAutomation(formData: FormData) {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const on = formData.get("on") === "yes";
  const existing = await db.kaushalSettings.findUnique({ where: { id: "default" } });
  if (existing) await db.kaushalSettings.update({ where: { id: "default" }, data: { automationOn: on, updatedById: actor.id } });
  else await db.kaushalSettings.create({ data: { id: "default", companies: (await loadKaushalCompanies()).chosen, automationOn: on, updatedById: actor.id } });
  await audit(actor.id, on ? "KAUSHAL_AUTOMATION_ON" : "KAUSHAL_AUTOMATION_OFF", "KaushalSettings", "default");
  refresh();
}

/** Super Admin: run today's automation now instead of waiting for 08:00. It carries on after the page returns. */
export async function runKaushalNow(previous: State): Promise<State> {
  void previous;
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const settings = await db.kaushalSettings.findUnique({ where: { id: "default" } });
  if (!settings?.automationOn) return { message: "Switch the automation on first." };
  after(async () => {
    try {
      await runKaushalAutomation({ by: actor.id });
    } catch (error) {
      console.error("[kaushal] run failed:", error instanceof Error ? error.message : error);
    }
  });
  return { message: "Started. Enrolments and e-mails go out over the next few minutes; reload this page to see the result." };
}

/** A member adds Kaushal courses in which they are not Green: one (`fn`) or all still on offer. */
export async function enrolMeInKaushal(_: State, formData: FormData): Promise<State> {
  const user = await requireUser();
  if (user.viewingAs) return { message: "You are viewing another person's account, so nothing can be changed." };
  if (!user.employeeId) return { message: "Learner profile required." };
  const { plans, courses } = await kaushalPlans(new Date(), user.employeeId);
  const mine = plans[0];
  if (!mine) return { message: "You are not in the Kaushal scheme." };
  const wanted = String(formData.get("fn") ?? "");
  const chosen = wanted === "all" ? mine.plan.offer : mine.plan.offer.filter((fn) => fn === wanted);
  if (!chosen.length) return { message: "That course is not open to add." };
  for (const fn of chosen) {
    const course = courses[fn];
    if (!course) continue;
    await db.enrollment.upsert({
      where: { employeeId_courseId: { employeeId: user.employeeId, courseId: course.id } },
      create: { employeeId: user.employeeId, courseId: course.id },
      update: {},
    });
    await audit(user.id, "KAUSHAL_SELF_ENROLLED", "Course", course.id, { function: fn });
  }
  revalidatePath("/learn/kaushal");
  revalidatePath("/learn/courses");
  return { message: `Added: ${chosen.map((fn) => `Kaushal ${FUNCTION_NAME[fn]}`).join(", ")}. ${chosen.length === 1 ? "It is" : "They are"} in My courses.` };
}
