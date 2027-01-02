import { Inbox } from "lucide-react";
import Link from "next/link";
import { EnrollmentRequestStatus, UserRole } from "@prisma/client";
import { approveEnrollmentRequests, declineEnrollmentRequest } from "@/actions/enrollment-requests";
import { ActionForm } from "@/components/action-form";
import { AdminHero } from "@/components/admin-ui";
import { withBase } from "@/lib/base-path";
import { db } from "@/lib/db";
import { formatIst } from "@/lib/ist";
import { requireRole } from "@/lib/session";

/** Decided requests stay listed this long, so an administrator can see what was done. */
const DECIDED_DAYS = 30;

const decidedCutoff = () => new Date(Date.now() - DECIDED_DAYS * 86_400_000);

/** Employees' requests to join a course: approve (which enrols them) or decline. Admin and Super Admin. */
export default async function EnrolmentRequestsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireRole(UserRole.ADMIN);
  const { q } = await searchParams;
  const search = (q ?? "").trim().slice(0, 100);

  const [pending, decided] = await Promise.all([
    db.enrollmentRequest.findMany({
      where: { status: EnrollmentRequestStatus.PENDING },
      include: {
        employee: { select: { name: true, employeeCode: true, designation: true, company: { select: { name: true } } } },
        course: { select: { id: true, title: true, category: true, status: true, isActive: true } },
      },
      orderBy: { requestedAt: "asc" },
    }),
    db.enrollmentRequest.findMany({
      where: { status: { not: EnrollmentRequestStatus.PENDING }, decidedAt: { gte: decidedCutoff() } },
      include: {
        employee: { select: { name: true, employeeCode: true } },
        course: { select: { id: true, title: true } },
        decidedBy: { select: { email: true, employee: { select: { name: true } } } },
      },
      orderBy: { decidedAt: "desc" },
      take: 200,
    }),
  ]);

  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = pending.filter((request) => {
    const text = [request.employee.name, request.employee.employeeCode, request.employee.company.name, request.course.title, request.course.category].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const open = (request: (typeof pending)[number]) => request.course.status === "PUBLISHED" && request.course.isActive;
  const approvable = shown.filter(open);

  return <main className="container wide">
    <AdminHero icon={Inbox} title="Enrolment requests" subtitle="Employees join courses themselves from Request a course, with no approval; each joining is listed below. Requests made before that (2 January 2027) can still be approved here." />
    <section className="card">
      {!pending.length && <p>No requests are waiting. New ones are approved automatically.</p>}
      {pending.length > 0 && <>
        <form className="employee-search" method="get" role="search">
          <input type="search" name="q" defaultValue={search} placeholder="Search an employee, employee code, company or course" aria-label="Search requests" maxLength={100} />
          <button type="submit">Search</button>
          {search && <a className="button secondary" href={withBase("/admin/enrolment-requests")}>Clear</a>}
        </form>
        <div className="reminder-all">
          <p><strong>{shown.length}</strong> request{shown.length === 1 ? "" : "s"} waiting{search ? ` match "${search}"` : ""}.</p>
          {approvable.length > 1 && <ActionForm key={approvable.map((request) => request.id).join()} action={approveEnrollmentRequests} submitLabel={`Approve all ${approvable.length} shown`}>
            {approvable.map((request) => <input key={request.id} type="hidden" name="requestId" value={request.id} />)}
          </ActionForm>}
        </div>
        <div className="table-wrap"><table>
          <thead><tr><th>Employee</th><th>Course</th><th>Reason</th><th>Asked on</th><th>Approve</th><th>Decline</th></tr></thead>
          <tbody>
            {shown.map((request) => <tr key={request.id}>
              <td><strong>{request.employee.name}</strong><br /><span className="muted">{request.employee.employeeCode} · {request.employee.designation} · {request.employee.company.name}</span></td>
              <td><Link href={`/admin/courses/${request.course.id}?view=learners`}>{request.course.title}</Link><br /><span className="muted">{request.course.category}</span>
                {!open(request) && <><br /><span className="error">Not open for enrolment now</span></>}</td>
              <td>{request.reason ?? <span className="muted">-</span>}</td>
              <td>{formatIst(request.requestedAt)}</td>
              <td>{open(request)
                ? <ActionForm action={approveEnrollmentRequests} submitLabel="Approve" buttonClassName="small" className="reminder-row"><input type="hidden" name="requestId" value={request.id} /></ActionForm>
                : <span className="muted">Publish or reactivate the course first</span>}</td>
              <td><ActionForm action={declineEnrollmentRequest} submitLabel="Decline" buttonClassName="small secondary" className="decline-row">
                <input type="hidden" name="requestId" value={request.id} />
                <input name="note" maxLength={500} placeholder="Note to the employee (optional)" aria-label={`Note to ${request.employee.name}`} />
              </ActionForm></td>
            </tr>)}
            {!shown.length && <tr><td colSpan={6}>No request matches.</td></tr>}
          </tbody>
        </table></div>
      </>}
    </section>

    {decided.length > 0 && <section className="card">
      <h2>Decided in the last {DECIDED_DAYS} days</h2>
      <div className="table-wrap"><table>
        <thead><tr><th>Employee</th><th>Course</th><th>Decision</th><th>By</th><th>On</th></tr></thead>
        <tbody>
          {decided.map((request) => <tr key={request.id}>
            <td>{request.employee.name} <span className="muted">({request.employee.employeeCode})</span></td>
            <td>{request.course.title}</td>
            <td>{request.status === "APPROVED" ? "Approved" : <>Declined{request.declineNote && <><br /><span className="muted">{request.declineNote}</span></>}</>}</td>
            <td>{request.decidedBy?.employee?.name ?? request.decidedBy?.email ?? <span className="muted">{request.status === "APPROVED" ? "Automatic" : "-"}</span>}</td>
            <td>{formatIst(request.decidedAt)}</td>
          </tr>)}
        </tbody>
      </table></div>
    </section>}
  </main>;
}
