import { db } from "@/lib/db";

/** What was acted on, in words, for the Activity History. Null when it cannot be told (it has probably just been deleted). */
async function labelFor(entityType: string, entityId: string): Promise<string | null> {
  switch (entityType) {
    case "Employee": {
      const row = await db.employee.findUnique({ where: { id: entityId }, select: { name: true, employeeCode: true } });
      return row ? `${row.name} (${row.employeeCode})` : null;
    }
    case "Course": {
      const row = await db.course.findUnique({ where: { id: entityId }, select: { title: true } });
      return row?.title ?? null;
    }
    case "User": {
      const row = await db.user.findUnique({ where: { id: entityId }, select: { email: true, employee: { select: { name: true } } } });
      return row ? (row.employee?.name ? `${row.employee.name} (${row.email})` : row.email) : null;
    }
    case "Classroom": {
      const row = await db.classroom.findUnique({ where: { id: entityId }, select: { name: true } });
      return row?.name ?? null;
    }
    case "CourseContent": {
      const row = await db.courseContent.findUnique({ where: { id: entityId }, select: { originalName: true } });
      return row?.originalName ?? null;
    }
    case "Lesson": {
      const row = await db.lesson.findUnique({ where: { id: entityId }, select: { title: true } });
      return row?.title ?? null;
    }
    case "Assessment": {
      const row = await db.assessment.findUnique({ where: { id: entityId }, select: { title: true } });
      return row?.title ?? null;
    }
    case "Enrollment": {
      const row = await db.enrollment.findUnique({ where: { id: entityId }, select: { employee: { select: { name: true } }, course: { select: { title: true } } } });
      return row ? `${row.employee.name} on ${row.course.title}` : null;
    }
    default:
      return null;
  }
}

/**
 * Write down that someone did something.
 *
 * The person's name and e-mail, and a label for what was acted on, are saved with the entry: the Activity History is
 * read days later, when the employee who was deleted, or the admin who has since left, can no longer be looked up.
 * Finding them is best effort and never stops the action being recorded, or the action itself.
 */
export async function audit(actorUserId: string | null, action: string, entityType: string, entityId?: string, metadata?: object) {
  let actorName: string | null = null;
  let actorEmail: string | null = null;
  let entityLabel: string | null = null;
  try {
    if (actorUserId) {
      const actor = await db.user.findUnique({ where: { id: actorUserId }, select: { email: true, employee: { select: { name: true } } } });
      actorEmail = actor?.email ?? null;
      actorName = actor?.employee?.name ?? null;
    }
    if (entityId) entityLabel = await labelFor(entityType, entityId);
  } catch (error) {
    console.error("[audit] could not look up who or what for", action, error instanceof Error ? error.message : error);
  }
  await db.auditLog.create({ data: { actorUserId, actorName, actorEmail, action, entityType, entityId, entityLabel, metadata } });
}
