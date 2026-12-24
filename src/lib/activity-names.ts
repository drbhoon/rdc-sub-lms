import { ENROLMENT_WINDOW_SECONDS } from "@/lib/activity-log";
import { db } from "@/lib/db";

type Row = { id: string; action: string; entityId: string | null; metadata: unknown; createdAt: Date };
type Person = { name: string; employeeCode: string };

const meta = (row: Row) => (row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata) ? row.metadata as Record<string, unknown> : {});

/**
 * What the Activity History has to look up: the course or classroom behind an id, and the learners behind an enrolment
 * entry that saved only how many there were (entries written before the names were saved).
 *
 * Those learners are the enrolments made on that course in the moments before the entry. They are named only when their
 * number is exactly the number recorded; otherwise (someone has since been removed, or two people enrolled at once) the
 * entry keeps its number, because a wrong name in this list would be worse than none.
 */
export async function loadActivityNames(rows: Row[]): Promise<{ lookup: Map<string, string>; enrolled: Map<string, Person[]> }> {
  const idsOf = (key: string) => [...new Set(rows.flatMap((row) => { const value = meta(row)[key]; return typeof value === "string" ? [value] : []; }))];
  const [courses, classrooms] = await Promise.all([
    db.course.findMany({ where: { id: { in: idsOf("courseId") } }, select: { id: true, title: true } }),
    db.classroom.findMany({ where: { id: { in: idsOf("classroomId") } }, select: { id: true, name: true } }),
  ]);
  const lookup = new Map([...courses.map((row) => [row.id, row.title] as const), ...classrooms.map((row) => [row.id, row.name] as const)]);

  const unnamed = rows.flatMap((row) => {
    const seconds = ENROLMENT_WINDOW_SECONDS[row.action];
    const data = meta(row);
    const count = Number(data.count ?? data.enrolled ?? 0);
    if (!seconds || !row.entityId || Array.isArray(data.learners) || !(count > 0)) return [];
    return [{ row, count, courseId: row.entityId, from: new Date(row.createdAt.getTime() - seconds * 1000) }];
  });
  const enrolled = new Map<string, Person[]>();
  if (unnamed.length) {
    const candidates = await db.enrollment.findMany({
      where: {
        courseId: { in: [...new Set(unnamed.map((item) => item.courseId))] },
        isTeacherPreview: false,
        enrolledAt: { gte: new Date(Math.min(...unnamed.map((item) => item.from.getTime()))) },
      },
      select: { courseId: true, enrolledAt: true, employee: { select: { name: true, employeeCode: true } } },
      orderBy: { employee: { name: "asc" } },
    });
    for (const { row, count, courseId, from } of unnamed) {
      const people = candidates.filter((item) => item.courseId === courseId && item.enrolledAt >= from && item.enrolledAt <= row.createdAt);
      if (people.length === count) enrolled.set(row.id, people.map((item) => item.employee));
    }
  }
  return { lookup, enrolled };
}
