"use server";

import { CourseKind, CourseStatus, UserRole } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { requireCourseManager } from "@/lib/course-access";
import { hasEmailColumn, parseCourseEnrollmentRow } from "@/lib/course-enrollment-import";
import { db } from "@/lib/db";
import { eligibleLearnerForCourseWhere } from "@/lib/enrollment-eligibility";
import { shareSessions } from "@/lib/ilt-mail";
import { enrolRoster, MAX_ROSTER_ROWS, queueEnrollmentEmails } from "@/lib/roster-enrolment";
import { requireRole } from "@/lib/session";
import { storage } from "@/lib/storage";
import { readTabularFile } from "@/lib/tabular-import";
import { eligibleTeacherWhere } from "@/lib/teacher-eligibility";
import { clearPreviewsForEnrolment, enrolTeachersAsPreview, removeTeacherPreviews } from "@/lib/teacher-preview";

const courseSchema = z.object({
  title: z.string().trim().min(3).max(150),
  category: z.string().trim().min(2).max(80),
  description: z.string().trim().min(10).max(5000),
  durationMinutes: z.coerce.number().int().min(1).max(10000),
  passPercentage: z.coerce.number().int().min(1).max(100),
  aiTokenLimit: z.coerce.number().int().min(0).max(10_000_000),
  kind: z.nativeEnum(CourseKind).default(CourseKind.STANDARD),
});

function uniqueIds(values: FormDataEntryValue[]) {
  return [...new Set(values.map(String).filter(Boolean))];
}

export async function createCourse(_: { message?: string }, formData: FormData) {
  const actor = await requireRole(UserRole.ADMIN);
  const parsed = courseSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { message: parsed.error.issues[0].message };
  const companyIds = uniqueIds(formData.getAll("companyIds"));
  const teacherIds = uniqueIds([...formData.getAll("teacherIds"), ...(formData.get("teacherId") ? [formData.get("teacherId")!] : [])]);
  if (!companyIds.length) return { message: "Select at least one company." };
  if (teacherIds.length) {
    const teacherCount = await db.user.count({ where: eligibleTeacherWhere(teacherIds) });
    if (teacherCount !== teacherIds.length) return { message: "One or more selected teachers are not eligible." };
  }

  const course = await db.course.create({
    data: {
      ...parsed.data,
      certificateEnabled: formData.get("certificateEnabled") === "on",
      leaderboardEnabled: formData.get("leaderboardEnabled") === "on",
      companies: { create: companyIds.map((companyId) => ({ companyId })) },
      teachers: teacherIds.length ? { create: teacherIds.map((userId) => ({ userId })) } : undefined,
    },
  });
  await enrolTeachersAsPreview(course.id, teacherIds);
  await audit(actor.id, "COURSE_CREATED", "Course", course.id);
  redirect(`/admin/courses/${course.id}`);
}

export async function updateCourse(_: { message?: string }, formData: FormData) {
  const actor = await requireRole(UserRole.ADMIN);
  const courseId = String(formData.get("courseId") ?? "");
  const parsed = courseSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { message: parsed.error.issues[0].message };
  const companyIds = uniqueIds(formData.getAll("companyIds"));
  if (!companyIds.length) return { message: "Select at least one company." };

  const course = await db.course.findUnique({
    where: { id: courseId },
    include: { companies: true, enrollments: { include: { employee: true } } },
  });
  if (!course) return { message: "Course not found." };

  const selected = new Set(companyIds);
  const enrolledRemovedCompanies = course.enrollments.filter((enrollment) => !selected.has(enrollment.employee.companyId));
  if (enrolledRemovedCompanies.length) return { message: "Cannot remove a company that already has enrolled learners. Inactivate the course or keep the company assigned." };

  await db.$transaction(async (tx) => {
    await tx.course.update({
      where: { id: courseId },
      data: {
        ...parsed.data,
        certificateEnabled: formData.get("certificateEnabled") === "on",
        leaderboardEnabled: formData.get("leaderboardEnabled") === "on",
      },
    });
    await tx.courseCompany.deleteMany({ where: { courseId, companyId: { notIn: companyIds } } });
    for (const companyId of companyIds) {
      await tx.courseCompany.upsert({
        where: { courseId_companyId: { courseId, companyId } },
        update: {},
        create: { courseId, companyId },
      });
    }
  });

  await audit(actor.id, "COURSE_UPDATED", "Course", courseId);
  revalidatePath("/", "layout");
  return { message: "Course details updated." };
}

export async function updateCourseTeachers(_: { message?: string }, formData: FormData) {
  const actor = await requireRole(UserRole.ADMIN);
  const courseId = String(formData.get("courseId") ?? "");
  const teacherIds = uniqueIds(formData.getAll("teacherIds"));
  const course = await db.course.findUnique({ where: { id: courseId }, select: { id: true } });
  if (!course) return { message: "Course not found." };
  if (teacherIds.length) {
    const teacherCount = await db.user.count({ where: eligibleTeacherWhere(teacherIds) });
    if (teacherCount !== teacherIds.length) return { message: "One or more selected teachers are not eligible." };
  }
  let added: string[] = [];
  let removed: string[] = [];
  await db.$transaction(async (tx) => {
    const before = new Set((await tx.courseTeacher.findMany({ where: { courseId }, select: { userId: true } })).map((row) => row.userId));
    added = teacherIds.filter((userId) => !before.has(userId));
    removed = [...before].filter((userId) => !teacherIds.includes(userId));
    await tx.courseTeacher.deleteMany({ where: teacherIds.length ? { courseId, userId: { notIn: teacherIds } } : { courseId } });
    for (const userId of teacherIds) {
      await tx.courseTeacher.upsert({
        where: { courseId_userId: { courseId, userId } },
        update: {},
        create: { courseId, userId },
      });
    }
    // A teacher taken off the course loses the preview that came with it. An
    // ordinary enrolment (isTeacherPreview false) is left alone.
    if (removed.length) {
      await removeTeacherPreviews({ courseId, employee: { user: { id: { in: removed } } } }, tx);
    }
    // Newly added only, so an admin's removal of a preview is not quietly undone.
    await enrolTeachersAsPreview(courseId, teacherIds.filter((userId) => !before.has(userId)), tx);
  });
  // A teacher added to a live-session course is sent the link of its sessions.
  if (added.length) {
    after(async () => {
      const users = await db.user.findMany({ where: { id: { in: added } }, select: { email: true, employee: { select: { id: true, name: true } } } });
      await shareSessions(courseId, users.map((user) => ({ id: user.employee?.id, name: user.employee?.name ?? user.email, email: user.email, teacher: true })))
        .catch((error) => console.error(`[ilt-invite] ${courseId}:`, error instanceof Error ? error.message : error));
    });
  }
  const changed = await db.user.findMany({ where: { id: { in: [...added, ...removed] } }, select: { id: true, email: true, employee: { select: { name: true } } } });
  const teacherNames = (ids: string[]) => changed.filter((user) => ids.includes(user.id)).map((user) => user.employee?.name ?? user.email);
  await audit(actor.id, "COURSE_TEACHERS_UPDATED", "Course", courseId, { added: teacherNames(added), removed: teacherNames(removed), teachersNow: teacherIds.length });
  revalidatePath("/admin/courses");
  revalidatePath(`/admin/courses/${courseId}`);
  revalidatePath("/teacher/courses");
  return { message: teacherIds.length ? "Teacher assignment updated." : "All teachers removed. Super Admin can still manage this course." };
}

export async function setCourseActive(formData: FormData) {
  const actor = await requireRole(UserRole.ADMIN);
  const courseId = String(formData.get("courseId") ?? "");
  const isActive = String(formData.get("isActive")) === "true";
  await db.course.update({ where: { id: courseId }, data: { isActive } });
  await audit(actor.id, isActive ? "COURSE_ACTIVATED" : "COURSE_INACTIVATED", "Course", courseId);
  revalidatePath("/admin/courses");
  revalidatePath(`/admin/courses/${courseId}`);
  revalidatePath("/learn/courses");
  revalidatePath("/teacher/courses");
}

export async function setCourseStatus(formData: FormData) {
  const courseId = String(formData.get("courseId"));
  const status = String(formData.get("status")) as CourseStatus;
  const actor = await requireCourseManager(courseId);
  const course = await db.course.findUniqueOrThrow({ where: { id: courseId }, include: { contents: { include: { lessons: true } } } });
  const allowed: Partial<Record<CourseStatus, CourseStatus[]>> = {
    DRAFT: [CourseStatus.CONTENT_UPLOADED], CONTENT_UPLOADED: [CourseStatus.AI_PROCESSING, CourseStatus.PENDING_TEACHER_APPROVAL],
    AI_PROCESSING: [CourseStatus.PENDING_TEACHER_APPROVAL], PENDING_TEACHER_APPROVAL: [CourseStatus.PUBLISHED, CourseStatus.DRAFT],
    PUBLISHED: [CourseStatus.PUBLISHED, CourseStatus.ARCHIVED, CourseStatus.DRAFT], ARCHIVED: [CourseStatus.DRAFT],
  };
  if (!allowed[course.status]?.includes(status)) throw new Error(`Invalid course transition from ${course.status} to ${status}`);
  if (status === CourseStatus.PUBLISHED) {
    const activeContents = course.contents.filter((content) => !content.rejectedAt);
    const ready = activeContents.length > 0 && activeContents.every((content) => content.processingStatus === "COMPLETED" && content.approvedAt && content.lessons.every((lesson) => lesson.approvedAt));
    if (!ready) throw new Error("All content and lessons must be processed and approved before publishing");
  }
  await db.$transaction(async (tx) => {
    await tx.course.update({ where: { id: courseId }, data: { status, hasPendingChanges: status === CourseStatus.PUBLISHED ? false : course.hasPendingChanges, publishedAt: status === CourseStatus.PUBLISHED ? new Date() : course.publishedAt } });
    if (status === CourseStatus.PUBLISHED) await tx.courseContent.updateMany({ where: { courseId, approvedAt: { not: null }, rejectedAt: null, aiOnly: false }, data: { isPublished: true } });
  });
  // A live-session course: the link goes to everyone enrolled, and to the teachers, as soon as the course is live.
  if (status === CourseStatus.PUBLISHED && course.kind === CourseKind.ILT) {
    after(async () => { await shareSessions(courseId).catch((error) => console.error(`[ilt-invite] ${courseId}:`, error instanceof Error ? error.message : error)); });
  }
  await audit(actor.id, `COURSE_${status}`, "Course", courseId);
  revalidatePath(`/admin/courses/${courseId}`);
  revalidatePath(`/teacher/courses/${courseId}`);
}

export async function approveContent(formData: FormData) {
  const courseId = String(formData.get("courseId"));
  const contentId = String(formData.get("contentId"));
  const actor = await requireCourseManager(courseId);
  const content = await db.courseContent.findFirst({ where: { id: contentId, courseId, processingStatus: "COMPLETED" } });
  if (!content) throw new Error("Content is not ready for approval");
  const course = await db.course.findUniqueOrThrow({ where: { id: courseId }, select: { status: true } });
  await db.$transaction([
    db.courseContent.update({ where: { id: contentId }, data: { approvedAt: new Date(), rejectedAt: null, rejectionReason: null } }),
    db.lesson.updateMany({ where: { courseContentId: contentId }, data: { approvedAt: new Date() } }),
    db.course.update({ where: { id: courseId }, data: { status: course.status === CourseStatus.PUBLISHED ? CourseStatus.PUBLISHED : CourseStatus.PENDING_TEACHER_APPROVAL, hasPendingChanges: true } }),
  ]);
  await audit(actor.id, "CONTENT_APPROVED", "CourseContent", contentId);
  revalidatePath(`/teacher/courses/${courseId}`);
}

export async function rejectContent(formData: FormData) {
  const courseId = String(formData.get("courseId"));
  const contentId = String(formData.get("contentId"));
  const reason = String(formData.get("reason") ?? "").trim();
  const actor = await requireCourseManager(courseId);
  if (reason.length < 5 || reason.length > 500) throw new Error("Provide a rejection reason between 5 and 500 characters");
  const content = await db.courseContent.findFirst({ where: { id: contentId, courseId, isPublished: false } });
  if (!content) throw new Error("Published content cannot be rejected");
  await db.courseContent.update({ where: { id: contentId }, data: { rejectedAt: new Date(), rejectionReason: reason, approvedAt: null } });
  const remaining = await db.courseContent.count({ where: { courseId, isPublished: false, rejectedAt: null } });
  await db.course.update({ where: { id: courseId }, data: { hasPendingChanges: remaining > 0 } });
  await audit(actor.id, "CONTENT_REJECTED", "CourseContent", contentId, { reason });
  revalidatePath(`/teacher/courses/${courseId}`);
}

export async function editLesson(formData: FormData) {
  const courseId = String(formData.get("courseId"));
  const lessonId = String(formData.get("lessonId"));
  const actor = await requireCourseManager(courseId);
  const title = String(formData.get("title") ?? "").trim();
  const summary = String(formData.get("summary") ?? "").trim();
  if (title.length < 3 || title.length > 150 || summary.length > 5000) throw new Error("Lesson title or summary is invalid");
  const lesson = await db.lesson.findFirst({ where: { id: lessonId, content: { courseId, isPublished: false } } });
  if (!lesson) throw new Error("Published lessons cannot be edited in place");
  // A written lesson (AI-made or typed) is edited as text; the teacher is expected to correct it before approving.
  const body = lesson.type === "TEXT" ? String(formData.get("body") ?? "").trim() : null;
  if (body !== null && (body.length < 20 || body.length > 20_000)) throw new Error("The lesson text must be between 20 and 20,000 characters");
  await db.lesson.update({ where: { id: lessonId }, data: { title, summary: summary || null, approvedAt: null, ...(body !== null ? { body } : {}) } });
  await db.courseContent.update({ where: { id: lesson.courseContentId }, data: { approvedAt: null, ...(body !== null ? { extractedText: body } : {}) } });
  await db.course.update({ where: { id: courseId }, data: { hasPendingChanges: true } });
  await audit(actor.id, "LESSON_EDITED", "Lesson", lessonId);
  revalidatePath(`/teacher/courses/${courseId}`);
}

export async function enrollEmployees(formData: FormData) {
  const actor = await requireRole(UserRole.ADMIN);
  const courseId = String(formData.get("courseId"));
  const employeeIds = uniqueIds(formData.getAll("employeeIds"));
  if (!employeeIds.length) return { message: "Select at least one employee." };
  const course = await db.course.findUniqueOrThrow({ where: { id: courseId }, include: { companies: true } });
  if (course.status !== CourseStatus.PUBLISHED) return { message: "Publish this course before enrolling learners." };
  if (!course.isActive) throw new Error("Inactive courses cannot receive new learner enrollments.");
  const eligible = await db.employee.findMany({
    where: eligibleLearnerForCourseWhere(employeeIds),
    select: { id: true, name: true, email: true, employeeCode: true },
  });
  // A teacher testing the course is not a learner yet: choosing them here makes them one.
  const existing = await db.enrollment.findMany({ where: { courseId, isTeacherPreview: false, employeeId: { in: eligible.map((employee) => employee.id) } }, select: { employeeId: true } });
  const existingIds = new Set(existing.map((enrollment) => enrollment.employeeId));
  const newEmployees = eligible.filter((employee) => !existingIds.has(employee.id));
  let teacherIds: string[] = [];
  if (newEmployees.length) {
    teacherIds = await db.$transaction(async (tx) => {
      const cleared = await clearPreviewsForEnrolment(courseId, newEmployees.map(({ id }) => id), tx);
      await tx.enrollment.createMany({ data: newEmployees.map(({ id }) => ({ employeeId: id, courseId })), skipDuplicates: true });
      return cleared;
    });
    queueEnrollmentEmails(newEmployees, course);
  }
  const wasTeacher = new Set(teacherIds);
  await audit(actor.id, "EMPLOYEES_ENROLLED", "Course", courseId, {
    count: newEmployees.length,
    learners: newEmployees.map(({ id, name, employeeCode }) => ({ name, employeeCode, ...(wasTeacher.has(id) ? { wasTeacherTesting: true } : {}) })),
  });
  revalidatePath(`/admin/courses/${courseId}`);
  revalidatePath("/admin/employees");
  const teacherNote = teacherIds.length ? ` ${teacherIds.length} of them had been testing it as a teacher: their test scores were removed and they now start as learners.` : "";
  return { message: `${newEmployees.length} employee(s) enrolled.${teacherNote} ${eligible.length - newEmployees.length} were already enrolled or not eligible.` };
}

export async function enrollEmployeesFromPicker(_: { message?: string }, formData: FormData) {
  return enrollEmployees(formData);
}

export type EnrollmentImportState = { message?: string };

/**
 * Enrol a whole course roster from one uploaded file. Matching and admitting
 * new learners is enrolRoster (lib/roster-enrolment.ts), shared with the
 * classroom upload; the enrolment e-mails go out after the response.
 */
export async function enrollFromTemplate(_: EnrollmentImportState, formData: FormData): Promise<EnrollmentImportState> {
  const courseId = String(formData.get("courseId") ?? "");
  const actor = await requireRole(UserRole.ADMIN);
  const course = await db.course.findUnique({ where: { id: courseId } });
  if (!course) return { message: "Course not found." };
  if (course.status !== CourseStatus.PUBLISHED) return { message: "Publish this course before enrolling learners." };
  if (!course.isActive) return { message: "Reactivate this course before enrolling new learners." };

  const file = formData.get("file");
  if (!(file instanceof File)) return { message: "Select a CSV or Excel roster file." };

  let rawRows: Awaited<ReturnType<typeof readTabularFile>>;
  try {
    rawRows = await readTabularFile(file);
  } catch (error) {
    return { message: error instanceof Error ? error.message : "The roster file could not be read." };
  }
  if (!rawRows.length) return { message: "The roster file is empty." };
  if (!hasEmailColumn(rawRows[0])) return { message: "The roster file must have an EMAIL column." };

  const rows = rawRows.map(parseCourseEnrollmentRow).filter((row) => row.email);
  const skippedNoEmail = rawRows.length - rows.length;
  if (!rows.length) return { message: "No row in the file has an e-mail address." };
  if (rows.length > MAX_ROSTER_ROWS) return { message: `The file has ${rows.length} learners; one upload can carry up to ${MAX_ROSTER_ROWS}. Split it into two files.` };

  const { created, enrolled, alreadyEnrolled, rowErrors, newlyEnrolled, codeReplaced } = await enrolRoster(course, rows);
  queueEnrollmentEmails(newlyEnrolled, course);

  await audit(actor.id, "COURSE_ROSTER_ENROLLED", "Course", courseId, {
    fileName: file.name, learners: newlyEnrolled.map(({ name, employeeCode }) => ({ name, employeeCode })),
    created, enrolled, alreadyEnrolled, skippedNoEmail, errors: rowErrors.length,
  });
  revalidatePath(`/admin/courses/${courseId}`);
  revalidatePath("/admin/employees");

  const notes: string[] = [];
  if (created) notes.push(`${created} new learner${created === 1 ? "" : "s"} added`);
  if (alreadyEnrolled) notes.push(`${alreadyEnrolled} already enrolled`);
  if (codeReplaced.length) notes.push(`${codeReplaced.length} employee code${codeReplaced.length === 1 ? " was" : "s were"} already in use by someone else, so ${codeReplaced.length === 1 ? "that learner was" : "those learners were"} given an INTERN- code (${codeReplaced.slice(0, 3).join(", ")}${codeReplaced.length > 3 ? ", and more" : ""})`);
  if (skippedNoEmail) notes.push(`${skippedNoEmail} row${skippedNoEmail === 1 ? "" : "s"} skipped with no e-mail`);
  if (rowErrors.length) notes.push(`${rowErrors.length} row${rowErrors.length === 1 ? "" : "s"} failed (${rowErrors.slice(0, 3).join("; ")}${rowErrors.length > 3 ? "; and more" : ""})`);

  return { message: `${enrolled} learner(s) enrolled from the file${notes.length ? ` — ${notes.join("; ")}` : ""}.` };
}

export async function enrollEmployeeInCourses(_: { message?: string }, formData: FormData) {
  const actor = await requireRole(UserRole.ADMIN);
  const employeeId = String(formData.get("employeeId") ?? "");
  const courseIds = uniqueIds(formData.getAll("courseIds"));
  if (!employeeId || !courseIds.length) return { message: "Select an employee and at least one course." };
  const employee = await db.employee.findUnique({ where: { id: employeeId }, include: { company: true, user: { include: { roles: true } } } });
  if (!employee || employee.status !== "ACTIVE") return { message: "Only active employees can be enrolled." };
  // No company gate. Any employee may be enrolled on any course and the admin
  // decides; matching by company was silently exclusive, because one firm under
  // two spellings left an employee eligible for nothing. Active and published
  // still hold — those are about the COURSE being fit to enrol on.
  const courses = await db.course.findMany({
    where: {
      id: { in: courseIds },
      isActive: true,
      status: CourseStatus.PUBLISHED,
    },
    include: { companies: true },
    orderBy: { title: "asc" },
  });
  if (!courses.length) return { message: "Only active, published courses can receive learner enrollments." };
  const existing = await db.enrollment.findMany({ where: { employeeId, isTeacherPreview: false, courseId: { in: courses.map((course) => course.id) } }, select: { courseId: true } });
  const existingIds = new Set(existing.map((enrollment) => enrollment.courseId));
  const newCourses = courses.filter((course) => !existingIds.has(course.id));
  if (newCourses.length) {
    await db.$transaction(async (tx) => {
      for (const course of newCourses) {
        await clearPreviewsForEnrolment(course.id, [employeeId], tx);
        await tx.enrollment.create({ data: { employeeId, courseId: course.id } });
      }
    });
    for (const course of newCourses) queueEnrollmentEmails([employee], course);
  }
  await audit(actor.id, "EMPLOYEE_ENROLLED_IN_COURSES", "Employee", employeeId, { count: newCourses.length, courses: newCourses.map((course) => course.title) });
  revalidatePath("/admin/employees");
  revalidatePath("/admin/courses");
  for (const course of newCourses) revalidatePath(`/admin/courses/${course.id}`);
  return {
    message: `${newCourses.length} course(s) allocated to ${employee.name}. ${courses.length - newCourses.length} were already allocated. ${courseIds.length - courses.length} were unavailable or not eligible.`,
  };
}

export async function deleteCourse(_: { message?: string }, formData: FormData): Promise<{ message?: string }> {
  // Permanent, and it takes every learner's results with it: Super Admin only.
  const actor = await requireRole(UserRole.SUPER_ADMIN);
  const courseId = String(formData.get("courseId") ?? "");
  const course = await db.course.findUnique({
    where: { id: courseId },
    include: {
      contents: { include: { lessons: { select: { pageAssetKeys: true } } } },
      // Named in the activity history: once the course is gone nothing else says who was on it.
      enrollments: { select: { isTeacherPreview: true, employee: { select: { name: true, employeeCode: true } } }, orderBy: { employee: { name: "asc" } } },
    },
  });
  if (!course) return { message: "Course not found." };
  if (String(formData.get("confirmTitle") ?? "").trim() !== course.title) return { message: "Type the complete course title exactly to confirm deletion." };
  const storedKeys = new Set<string>();
  for (const content of course.contents) {
    storedKeys.add(content.storedKey);
    for (const lesson of content.lessons) {
      if (Array.isArray(lesson.pageAssetKeys)) {
        for (const key of lesson.pageAssetKeys) if (typeof key === "string") storedKeys.add(key);
      }
    }
  }
  await db.course.delete({ where: { id: courseId } });
  await audit(actor.id, "COURSE_DELETED", "Course", courseId, {
    title: course.title,
    learnersRemoved: course.enrollments.map((row) => ({ ...row.employee, ...(row.isTeacherPreview ? { teacherPreview: true } : {}) })),
  });
  await Promise.allSettled([...storedKeys].map((key) => storage.delete(key)));
  revalidatePath("/", "layout");
  redirect("/admin/courses");
}
