import Link from "next/link";
import { EnrollmentRequestStatus } from "@prisma/client";
import { withdrawEnrollmentRequest } from "@/actions/enrollment-requests";
import { CourseRequestList } from "@/components/course-request-list";
import { coverFor } from "@/lib/course-cover";
import { db } from "@/lib/db";
import { formatIst } from "@/lib/ist";
import { requireUser } from "@/lib/session";

/**
 * An employee asks to join a course. Every published, active course they are not already a learner on can be asked
 * for (Dr Bhoon, 2026-12-25: all courses, not only their company's); an Admin or Super Admin approves it.
 */
export default async function RequestCoursePage() {
  const user = await requireUser();
  if (!user.employeeId) {
    return <main className="container">
      <h1>Request a course</h1>
      <div className="card"><p>Your sign-in is not linked to an employee record, so you cannot request a course.</p></div>
    </main>;
  }

  const [courses, enrolled, requests] = await Promise.all([
    db.course.findMany({
      where: { status: "PUBLISHED", isActive: true },
      select: { id: true, title: true, category: true, durationMinutes: true, description: true },
      orderBy: [{ category: "asc" }, { title: "asc" }],
    }),
    db.enrollment.findMany({ where: { employeeId: user.employeeId, isTeacherPreview: false }, select: { courseId: true } }),
    db.enrollmentRequest.findMany({
      where: { employeeId: user.employeeId },
      include: { course: { select: { title: true, category: true } } },
      orderBy: { requestedAt: "desc" },
    }),
  ]);

  const enrolledIds = new Set(enrolled.map((row) => row.courseId));
  const pending = requests.filter((request) => request.status === EnrollmentRequestStatus.PENDING);
  const pendingIds = new Set(pending.map((request) => request.courseId));
  const declined = new Map(requests.filter((request) => request.status === EnrollmentRequestStatus.DECLINED).map((request) => [request.courseId, request]));
  const requestable = courses.filter((course) => !enrolledIds.has(course.id) && !pendingIds.has(course.id));

  return <main className="container">
    <p><Link href="/learn/courses">&larr; My courses</Link></p>
    <header className="home-head">
      <h1>Request a course</h1>
      <p className="muted">Ask to join a course. An administrator approves it, and you get an e-mail either way.</p>
    </header>

    {pending.length > 0 && <section className="card">
      <h2>Waiting for approval</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Course</th><th>Asked on</th><th></th></tr></thead>
        <tbody>
          {pending.map((request) => <tr key={request.id}>
            <td><strong>{request.course.category} - {request.course.title}</strong>{request.reason && <><br /><span className="muted">{request.reason}</span></>}</td>
            <td>{formatIst(request.requestedAt)}</td>
            <td><form action={withdrawEnrollmentRequest}><input type="hidden" name="requestId" value={request.id} /><button className="small secondary">Withdraw</button></form></td>
          </tr>)}
        </tbody>
      </table></div>
    </section>}

    <section className="card">
      <h2>Courses you can ask for</h2>
      <CourseRequestList courses={requestable.map((course) => ({
        id: course.id,
        title: course.title,
        category: course.category,
        minutes: course.durationMinutes,
        description: course.description,
        cover: coverFor(course.title),
        declined: declined.has(course.id),
        declinedNote: declined.get(course.id)?.declineNote ?? null,
      }))} />
    </section>
  </main>;
}
