"use server";

import { UserRole } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { FUNCTIONS, FUNCTION_NAME, parseColour } from "@/lib/kaushal-scheme";
import { loadKaushalCompanies } from "@/lib/kaushal-standing";
import { requireRole } from "@/lib/session";
import { getField, readTabularFile } from "@/lib/tabular-import";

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
  const employee = await db.employee.findUnique({ where: { id: employeeId }, select: { name: true, employeeCode: true } });
  if (!employee) return { message: "That employee was not found." };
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
