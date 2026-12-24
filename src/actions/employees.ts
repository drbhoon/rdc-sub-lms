"use server";

import { archiveEmployees, masterSeenCutoff, notInMasterArchivable, REASON_ADMIN, REASON_NOT_IN_MASTER, removeDuplicateRecords, restoreEmployee as restoreFromArchive, retireDuplicateEmployees, reasonReplacedBy } from "@/lib/employee-lifecycle";
import { normalizeEmployeeCode } from "@/lib/employee-duplicates";
import ExcelJS from "exceljs";
import { parse } from "csv-parse/sync";
import path from "node:path";
import { EmployeeStatus, Prisma, UserRole } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { queueTeacherRoleEmails } from "@/lib/course-notifications";
import { missingEmployeeColumns, normalizeEmployeeImportRow } from "@/lib/employee-import";
import { resolvePersonId } from "@/lib/identity";
import { syncEmployeesFromMaster } from "@/lib/master-sync";
import type { MasterSource } from "@/lib/master";
import { requireRole } from "@/lib/session";

type ImportRow = Record<string, unknown>;
export type EmployeeImportState = { message?: string; preview?: boolean };

const employeeSchema = z.object({
  employeeCode: z.string().trim().min(1, "Employee code is required.").max(50),
  name: z.string().trim().min(2, "Employee name is required.").max(150),
  email: z.string().trim().email("Enter a valid email address.").max(254),
  companyId: z.string().min(1, "Select a company."),
  department: z.string().trim().max(120).optional(),
  designation: z.string().trim().min(2, "Designation is required.").max(120),
  locationPlant: z.string().trim().max(120).optional(),
  managerName: z.string().trim().max(150).optional(),
  mobileNumber: z.string().trim().max(30).optional(),
});

export async function createEmployee(_: { message?: string }, formData: FormData) {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const parsed = employeeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { message: parsed.error.issues[0].message };
  const input = parsed.data;
  const email = input.email.toLowerCase();
  const makeSuperAdmin = formData.get("superAdmin") === "on";
  const makeAdmin = formData.get("admin") === "on" || makeSuperAdmin;
  const makeTeacher = formData.get("teacher") === "on" || makeSuperAdmin;
  const company = await db.company.findUnique({ where: { id: input.companyId }, select: { id: true } });
  if (!company) return { message: "Selected company was not found." };

  // Resolved OUTSIDE the transaction: it is a network call to another
  // container, and holding a database transaction open across one is how a
  // slow neighbour turns into lock contention here. A null result is fine.
  const personId = await resolvePersonId(email, input.name, input.employeeCode);

  const newTeachers: string[] = [];
  try {
    const employee = await db.$transaction(async (tx) => {
      const created = await tx.employee.create({
        data: {
          employeeCode: input.employeeCode,
          name: input.name,
          email,
          personId,
          companyId: company.id,
          department: input.department || "General",
          designation: input.designation,
          locationPlant: input.locationPlant || null,
          managerName: input.managerName || null,
          mobileNumber: input.mobileNumber || null,
          status: EmployeeStatus.ACTIVE,
          source: "UPLOAD",
        },
      });
      const existingUser = await tx.user.findUnique({ where: { email }, include: { roles: true } });
      if (existingUser?.employeeId) throw new Error("This email is already linked to another employee.");
      const hadTeacher = existingUser?.roles.some((grant) => grant.role === UserRole.TEACHER) ?? false;
      const user = existingUser
        ? await tx.user.update({ where: { id: existingUser.id }, data: { employeeId: created.id } })
        : await tx.user.create({ data: { email, employeeId: created.id } });
      const roles = [UserRole.LEARNER, ...(makeTeacher ? [UserRole.TEACHER] : []), ...(makeAdmin ? [UserRole.ADMIN] : []), ...(makeSuperAdmin ? [UserRole.SUPER_ADMIN] : [])];
      await tx.userRoleGrant.createMany({ data: roles.map((role) => ({ userId: user.id, role })), skipDuplicates: true });
      if (makeTeacher && !hadTeacher) newTeachers.push(user.id);
      return created;
    });
    queueTeacherRoleEmails(newTeachers);
    await audit(actor.id, "EMPLOYEE_CREATED", "Employee", employee.id, { employeeCode: employee.employeeCode, email });
    revalidatePath("/admin/employees");
    revalidatePath("/admin/courses");
    return { message: `${employee.name} was added successfully.` };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { message: "Employee code or email address already exists." };
    return { message: error instanceof Error ? error.message : "Employee could not be added." };
  }
}

export async function deleteEmployee(_: { message?: string }, formData: FormData) {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const employeeId = String(formData.get("employeeId") ?? "");
  if (formData.get("confirmDelete") !== "on") return { message: "Tick the confirmation box before deleting." };
  const employee = await db.employee.findUnique({
    where: { id: employeeId },
    include: { user: { include: { roles: true } } },
  });
  if (!employee) return { message: "Employee not found." };
  if (actor.employeeId === employee.id) return { message: "You cannot delete your own employee record." };
  const isSuperAdmin = employee.user?.roles.some((grant) => grant.role === UserRole.SUPER_ADMIN) ?? false;
  if (isSuperAdmin) {
    const superAdminCount = await db.userRoleGrant.count({ where: { role: UserRole.SUPER_ADMIN } });
    if (superAdminCount <= 1) return { message: "The last Super Admin cannot be deleted." };
  }

  await db.$transaction(async (tx) => {
    if (employee.user) await tx.user.delete({ where: { id: employee.user.id } });
    await tx.employee.delete({ where: { id: employee.id } });
  });
  await audit(actor.id, "EMPLOYEE_DELETED", "Employee", employee.id, { employeeCode: employee.employeeCode, name: employee.name, email: employee.email });
  revalidatePath("/", "layout");
  return { message: `${employee.name} was deleted.` };
}

/** Move someone to the Archive by hand: kept and reported on, but hidden, unable to sign in, never offered for enrolment. */
export async function archiveEmployee(_: { message?: string }, formData: FormData) {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const employeeId = String(formData.get("employeeId") ?? "");
  // When archiving the older half of a pair, the form says which record replaces it.
  const keepCode = String(formData.get("keepCode") ?? "").trim();
  const employee = await db.employee.findUnique({ where: { id: employeeId }, include: { user: { include: { roles: true } } } });
  if (!employee) return { message: "Employee not found." };
  if (actor.employeeId === employee.id) return { message: "You cannot archive your own record." };
  const isSuperAdmin = employee.user?.roles.some((grant) => grant.role === UserRole.SUPER_ADMIN) ?? false;
  if (isSuperAdmin) {
    const superAdminCount = await db.userRoleGrant.count({ where: { role: UserRole.SUPER_ADMIN } });
    if (superAdminCount <= 1) return { message: "The last Super Admin cannot be archived." };
  }
  const moved = await archiveEmployees([employee.id], keepCode ? reasonReplacedBy(keepCode) : REASON_ADMIN);
  if (!moved) return { message: `${employee.name} is already archived.` };
  await audit(actor.id, "EMPLOYEE_ARCHIVED", "Employee", employee.id, { employeeCode: employee.employeeCode, reason: keepCode ? reasonReplacedBy(keepCode) : REASON_ADMIN });
  revalidatePath("/admin/employees");
  return { message: `${employee.name} was moved to the Archive.` };
}

/** Bring someone back from the Archive as an active employee. */
export async function restoreEmployee(_: { message?: string }, formData: FormData) {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const employeeId = String(formData.get("employeeId") ?? "");
  const employee = await db.employee.findUnique({ where: { id: employeeId }, select: { id: true, name: true, employeeCode: true } });
  if (!employee) return { message: "Employee not found." };
  if (!await restoreFromArchive(employee.id)) return { message: `${employee.name} is not in the Archive.` };
  await audit(actor.id, "EMPLOYEE_RESTORED", "Employee", employee.id, { employeeCode: employee.employeeCode });
  revalidatePath("/admin/employees");
  return { message: `${employee.name} is active again.` };
}

/** Look for the same person recorded twice (same portal person id) and archive the older record. */
export async function checkDuplicateEmployees() {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const retired = await retireDuplicateEmployees();
  if (retired.length) {
    await audit(actor.id, "EMPLOYEES_DUPLICATES_ARCHIVED", "Employee", undefined, { count: retired.length, pairs: retired.slice(0, 50) });
    revalidatePath("/admin/employees");
  }
  return { message: retired.length
    ? `${retired.length} older record${retired.length === 1 ? "" : "s"} archived: ${retired.slice(0, 5).map((row) => `${row.archivedCode} replaced by ${row.keptCode}`).join("; ")}${retired.length > 5 ? "; and more" : ""}.`
    : "No duplicate records found." };
}

export async function importEmployees(_: EmployeeImportState, formData: FormData): Promise<EmployeeImportState> {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return { message: "Select a CSV or Excel file." };
  if (file.size > 10 * 1024 * 1024) return { message: "Employee files must be under 10 MB." };

  let rows: ImportRow[];
  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    if (path.extname(file.name).toLowerCase() === ".csv") {
      rows = parse(buffer, { columns: true, skip_empty_lines: true, trim: true, bom: true }) as ImportRow[];
    } else {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
      const sheet = workbook.worksheets[0];
      if (!sheet) throw new Error("Workbook has no worksheets");
      const headings = (sheet.getRow(1).values as unknown[]).slice(1).map((value) => String(value ?? "").trim());
      rows = [];
      sheet.eachRow((row, rowNumber) => {
        if (rowNumber === 1) return;
        const record: ImportRow = {};
        headings.forEach((heading, index) => { record[heading] = row.getCell(index + 1).text.trim(); });
        rows.push(record);
      });
    }
  } catch { return { message: "The employee file could not be read." }; }
  rows = rows.filter((row) => Object.values(row).some((value) => String(value ?? "").trim()));
  if (!rows.length) return { message: "The employee file is empty." };

  const missing = missingEmployeeColumns(rows[0]);
  if (missing.length) return { message: `Missing columns: ${missing.join(", ")}` };
  const errors: string[] = [];
  const normalized = rows.map((row, index) => {
    const record = normalizeEmployeeImportRow(row);
    if (!record.employeeCode || !record.name || !record.email.includes("@") || !record.company || !record.designation || !record.statusIsValid || !record.roleIsValid) errors.push(`Row ${index + 2} has invalid required values, status, or role.`);
    return record;
  });
  // The code spelled another way ("rdc-0123" for "RDC123") is the same person, not a new one:
  // use the code already held, so the row updates that record instead of adding a second.
  const held = await db.employee.findMany({ select: { employeeCode: true } });
  const heldByNormalized = new Map(held.map((row) => [normalizeEmployeeCode(row.employeeCode), row.employeeCode]));
  let respelled = 0;
  for (const row of normalized) {
    const existing = heldByNormalized.get(normalizeEmployeeCode(row.employeeCode));
    if (existing && existing !== row.employeeCode) { row.employeeCode = existing; respelled += 1; }
  }
  const duplicateCodes = normalized.filter((row, index) => normalized.findIndex((candidate) => candidate.employeeCode === row.employeeCode) !== index);
  const duplicateEmails = normalized.filter((row, index) => normalized.findIndex((candidate) => candidate.email === row.email) !== index);
  if (duplicateCodes.length) errors.push("The file contains duplicate employee codes.");
  if (duplicateEmails.length) errors.push("The file contains duplicate email addresses.");
  if (errors.length) return { message: errors.slice(0, 10).join(" ") };
  const conflicts = await db.employee.findMany({ where: { email: { in: normalized.map((row) => row.email) } }, select: { email: true, employeeCode: true } });
  if (conflicts.some((existing) => normalized.some((row) => row.email === existing.email && row.employeeCode !== existing.employeeCode))) {
    return { message: "An email address in the file already belongs to a different employee code." };
  }
  if (formData.get("intent") === "preview") {
    const active = normalized.filter((row) => row.status === EmployeeStatus.ACTIVE).length;
    return { message: `${normalized.length} valid rows: ${active} active and ${normalized.length - active} inactive. Review the source file, then import.`, preview: true };
  }

  // Every person id is resolved BEFORE the transaction opens. Doing it inside
  // the loop would hold a database transaction open across one network call
  // per row — a 200-row import would keep locks for as long as the slowest
  // container took to answer 200 times.
  //
  // Ten at a time: fast enough for a bulk import, gentle enough not to arrive
  // at the portal as a burst. resolvePersonId never throws, so a failure is a
  // null in the map and nothing more.
  const personIds = new Map<string, string | null>();
  for (let i = 0; i < normalized.length; i += 10) {
    const chunk = normalized.slice(i, i + 10);
    const resolved = await Promise.all(
      chunk.map((row) => resolvePersonId(row.email, row.name, row.employeeCode)),
    );
    chunk.forEach((row, index) => personIds.set(row.employeeCode, resolved[index]));
  }

  const newTeachers: string[] = [];
  await db.$transaction(async (tx) => {
    for (const row of normalized) {
      const company = await tx.company.upsert({ where: { name: row.company }, update: {}, create: { name: row.company } });
      const personId = personIds.get(row.employeeCode) ?? null;
      const employeeData = {
        employeeCode: row.employeeCode,
        name: row.name,
        email: row.email,
        department: row.department,
        designation: row.designation,
        locationPlant: row.locationPlant,
        status: row.status,
        managerName: row.managerName,
        mobileNumber: row.mobileNumber,
      };
      const employee = await tx.employee.upsert({
        where: { employeeCode: row.employeeCode },
        // On update, only SET a person id — never clear one. A resolve that
        // failed this run must not wipe a link established on a previous one.
        update: {
          ...employeeData,
          companyId: company.id,
          ...(personId ? { personId } : {}),
        },
        // New here: flagged as uploaded, so records that did not come from the master can be told apart.
        create: { ...employeeData, companyId: company.id, personId, source: "UPLOAD" },
      });
      const existingUser = await tx.user.findUnique({ where: { employeeId: employee.id } });
      const user = existingUser
        ? await tx.user.update({ where: { id: existingUser.id }, data: { email: row.email } })
        : await tx.user.upsert({ where: { email: row.email }, update: { employeeId: employee.id }, create: { email: row.email, employeeId: employee.id } });
      for (const role of row.roles) {
        if (role === UserRole.TEACHER) {
          const held = await tx.userRoleGrant.findUnique({ where: { userId_role: { userId: user.id, role } } });
          if (!held) newTeachers.push(user.id);
        }
        await tx.userRoleGrant.upsert({ where: { userId_role: { userId: user.id, role } }, update: {}, create: { userId: user.id, role } });
      }
      if (row.status === EmployeeStatus.INACTIVE) await tx.session.deleteMany({ where: { userId: user.id } });
    }
  });
  queueTeacherRoleEmails(newTeachers);
  // A person re-uploaded under a new e-mail leaves the older record behind: tidy it away.
  const retiredAfterImport = await retireDuplicateEmployees();
  await audit(actor.id, "EMPLOYEES_IMPORTED", "Employee", undefined, { count: normalized.length, fileName: file.name, duplicatesArchived: retiredAfterImport.length, codesRespelled: respelled });
  revalidatePath("/admin/employees");
  return { message: `${normalized.length} employee records imported successfully.${retiredAfterImport.length ? ` ${retiredAfterImport.length} older record${retiredAfterImport.length === 1 ? "" : "s"} of the same person moved to the Archive.` : ""}${respelled ? ` ${respelled} row${respelled === 1 ? "" : "s"} used an employee code spelled differently from the one held, and updated that person instead of adding a new one.` : ""}`, preview: false };
}

export async function grantTeacher(formData: FormData) {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const userId = String(formData.get("userId"));
  const held = await db.userRoleGrant.findUnique({ where: { userId_role: { userId, role: UserRole.TEACHER } } });
  await db.userRoleGrant.upsert({ where: { userId_role: { userId, role: UserRole.TEACHER } }, update: {}, create: { userId, role: UserRole.TEACHER } });
  if (!held) queueTeacherRoleEmails([userId]);
  await audit(actor.id, "TEACHER_ROLE_GRANTED", "User", userId);
  revalidatePath("/admin/employees");
}

export async function updateUserRoles(_: { message?: string }, formData: FormData) {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const userId = String(formData.get("userId") ?? "");
  const makeSuperAdmin = formData.get("superAdmin") === "on";
  // A Super Admin is an Admin too; the box is ticked for them and stays so.
  const makeAdmin = formData.get("admin") === "on" || makeSuperAdmin;
  const makeTeacher = formData.get("teacher") === "on" || makeSuperAdmin;
  const user = await db.user.findUnique({
    where: { id: userId },
    include: { employee: true, roles: true, coursesTaught: { include: { course: true } } },
  });
  if (!user || user.employee?.status !== EmployeeStatus.ACTIVE) return { message: "Only active employees can have roles changed." };

  const currentlySuperAdmin = user.roles.some((role) => role.role === UserRole.SUPER_ADMIN);
  if (actor.id === userId && currentlySuperAdmin && !makeSuperAdmin) return { message: "You cannot remove your own Super Admin role." };
  if (currentlySuperAdmin && !makeSuperAdmin) {
    const superAdminCount = await db.userRoleGrant.count({ where: { role: UserRole.SUPER_ADMIN } });
    if (superAdminCount <= 1) return { message: "At least one Super Admin must remain." };
  }
  if (!makeTeacher && user.coursesTaught.length) {
    const courseNames = user.coursesTaught.slice(0, 3).map((assignment) => assignment.course.title).join(", ");
    return { message: `Reassign this teacher from ${user.coursesTaught.length} course(s) first: ${courseNames}${user.coursesTaught.length > 3 ? ", ..." : ""}` };
  }

  await db.$transaction(async (tx) => {
    await tx.userRoleGrant.upsert({ where: { userId_role: { userId, role: UserRole.LEARNER } }, update: {}, create: { userId, role: UserRole.LEARNER } });
    if (makeTeacher) await tx.userRoleGrant.upsert({ where: { userId_role: { userId, role: UserRole.TEACHER } }, update: {}, create: { userId, role: UserRole.TEACHER } });
    else await tx.userRoleGrant.deleteMany({ where: { userId, role: UserRole.TEACHER } });
    if (makeAdmin) await tx.userRoleGrant.upsert({ where: { userId_role: { userId, role: UserRole.ADMIN } }, update: {}, create: { userId, role: UserRole.ADMIN } });
    else await tx.userRoleGrant.deleteMany({ where: { userId, role: UserRole.ADMIN } });
    if (makeSuperAdmin) await tx.userRoleGrant.upsert({ where: { userId_role: { userId, role: UserRole.SUPER_ADMIN } }, update: {}, create: { userId, role: UserRole.SUPER_ADMIN } });
    else await tx.userRoleGrant.deleteMany({ where: { userId, role: UserRole.SUPER_ADMIN } });
  });

  // The roles were loaded before the change, so this is exactly "was not a
  // teacher, is one now" — ticking Save again on a teacher sends nothing.
  if (makeTeacher && !user.roles.some((grant) => grant.role === UserRole.TEACHER)) queueTeacherRoleEmails([userId]);

  await audit(actor.id, "USER_ROLES_UPDATED", "User", userId, { teacher: makeTeacher, admin: makeAdmin, superAdmin: makeSuperAdmin });
  revalidatePath("/admin/employees");
  revalidatePath("/admin/courses");
  revalidatePath("/teacher/courses");
  return { message: "Roles updated." };
}

/**
 * Pull learners straight from the shared employee master.
 *
 * LMS kept its own list, filled from an Excel upload, so the same people were
 * maintained twice and drifted apart between uploads. The master is already
 * refreshed nightly from ZingHR (on roll) and Truein (off roll), and every
 * other app on the platform reads it — this makes LMS one of them.
 *
 * The Excel upload stays. It is the only way in for a learner who is in neither
 * feed, which is a real case here: LMS is deliberately open to people the
 * employee master will never hold.
 *
 * NOT one big transaction. The first version wrapped all ~1500 upserts in one,
 * and a single e-mail collision aborted the entire import — HR pressed the
 * button and got a server error with nothing imported at all. Work is committed
 * in chunks now, so one bad row costs that chunk and nothing else, and the whole
 * operation is idempotent, so re-running finishes the job.
 */
export async function importEmployeesFromMaster(
  _: EmployeeImportState,
  formData: FormData,
): Promise<EmployeeImportState> {
  const actor = await requireRole(UserRole.SUPER_ADMIN);

  // Unticking both means everybody, which is what an empty filter means to the
  // master too — better than refusing and making HR guess.
  const sources: MasterSource[] = [];
  if (formData.get("onroll") === "on") sources.push("onroll");
  if (formData.get("offroll") === "on") sources.push("offroll");

  let result;
  try {
    result = await syncEmployeesFromMaster(sources);
  } catch (error) {
    return { message: error instanceof Error ? error.message : "The employee master could not be reached." };
  }

  await audit(actor.id, "EMPLOYEES_IMPORTED_FROM_MASTER", "Employee", undefined, {
    sources: sources.length ? sources : ["all"],
    created: result.created,
    updated: result.updated,
    emailsChanged: result.emailsChanged,
    archivedLeavers: result.archivedLeavers,
    restored: result.restored,
    retiredDuplicates: result.retiredDuplicates,
    skippedNoEmail: result.skippedNoEmail,
    duplicateEmails: result.duplicateEmails,
    conflicts: result.conflicts,
    clashes: result.clashes,
    failedChunks: result.failedChunks,
  });
  revalidatePath("/admin/employees");
  revalidatePath("/admin/courses");

  return { message: result.summary, preview: false };
}

/**
 * Remove the extra record of people who are here twice (same name, different
 * e-mail). Each ticked row is "<record to remove>:<record to keep>".
 */
export async function removeSameNameDuplicates(_: { message?: string }, formData: FormData) {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const pairs = formData.getAll("remove").map(String).map((value) => value.split(":")).filter((parts) => parts.length === 2 && parts[0] && parts[1])
    .map(([id, keepId]) => ({ id, keepId }));
  if (!pairs.length) return { message: "Tick the records to remove." };
  if (pairs.length > 200) return { message: "Remove at most 200 at a time." };
  const outcome = await removeDuplicateRecords(pairs, actor.employeeId);
  await audit(actor.id, "EMPLOYEES_DUPLICATES_REMOVED", "Employee", undefined, { ...outcome, pairs: pairs.slice(0, 50) });
  revalidatePath("/admin/employees");
  const parts = [
    outcome.deleted ? `${outcome.deleted} deleted (nothing was recorded on them)` : "",
    outcome.archived ? `${outcome.archived} archived instead, because they had learning on record` : "",
    outcome.enrollmentsCarried ? `${outcome.enrollmentsCarried} course enrolment${outcome.enrollmentsCarried === 1 ? "" : "s"} carried over to the record kept` : "",
  ].filter(Boolean);
  return { message: `${parts.join("; ") || "Nothing was changed."}.${outcome.skipped.length ? ` Not touched: ${outcome.skipped.join("; ")}.` : ""}` };
}

/** Move many people the master does not know to the Archive at once. Teachers, Super Admins and yourself are never moved. */
export async function archiveNotInMaster(_: { message?: string }, formData: FormData) {
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const ids = [...new Set(formData.getAll("employeeIds").map(String).filter(Boolean))];
  if (!ids.length) return { message: "Tick the people to archive first." };
  if (ids.length > 2000) return { message: "Archive at most 2,000 at a time." };
  const cutoff = await masterSeenCutoff();
  // Until a sync has run, nobody is known to be "not in master": refuse rather than archive everyone.
  if (!cutoff) return { message: "Run “Sync Employee Data with Master” first, so it is known who is in the master." };
  // Checked again here, not trusted from the page: only people still not in the master, and never staff with roles.
  const allowed = await notInMasterArchivable(cutoff, ids, actor.employeeId);
  const people = await db.employee.findMany({ where: { id: { in: allowed } }, select: { name: true, employeeCode: true }, orderBy: { name: "asc" } });
  const moved = await archiveEmployees(allowed, REASON_NOT_IN_MASTER);
  await audit(actor.id, "EMPLOYEES_BULK_ARCHIVED", "Employee", undefined, { asked: ids.length, archived: moved, employees: people });
  revalidatePath("/admin/employees");
  const left = ids.length - allowed.length;
  return { message: `${moved} moved to the Archive.${left ? ` ${left} left alone (in the master now, or a Teacher / Super Admin, or you).` : ""} You can restore anyone from the Archive tab.` };
}
