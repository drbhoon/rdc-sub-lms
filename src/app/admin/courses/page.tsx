import { BookOpen } from "lucide-react";
import { AdminHero } from "@/components/admin-ui";
import Link from "next/link";
import { UserRole } from "@prisma/client";
import { createCourse } from "@/actions/courses";
import { ActionForm } from "@/components/action-form";
import { CollapsibleCard } from "@/components/collapsible-card";
import { coverFor } from "@/lib/course-cover";
import { CompactCourseTile } from "@/components/compact-course-tile";
import { CourseSearch } from "@/components/course-search";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { eligibleTeacherWhere } from "@/lib/teacher-eligibility";
import { learnersOnly } from "@/lib/teacher-preview";

export default async function CoursesPage() {
  await requireRole(UserRole.ADMIN);
  const [courses, companies, teachers] = await Promise.all([
    db.course.findMany({
      include: {
        teachers: { include: { user: { include: { employee: true } } } },
        companies: { include: { company: true } },
        _count: { select: { enrollments: { where: learnersOnly }, contents: true } },
      },
      orderBy: { updatedAt: "desc" },
    }),
    db.company.findMany({ orderBy: { name: "asc" } }),
    db.user.findMany({
      where: eligibleTeacherWhere(),
      include: { employee: true },
      orderBy: [{ employee: { name: "asc" } }, { email: "asc" }],
    }),
  ]);

  // Small lines, three across, with the full tile on hover: the list runs past 100 courses.
  const card = (course: (typeof courses)[number]) => <CompactCourseTile key={course.id} href={`/admin/courses/${course.id}`} category={course.category}
    title={course.title} cover={coverFor(course.title)} inactive={!course.isActive}><div className="course-tile">
    <div className="tile-cover" style={{ background: coverFor(course.title) }}>
      <span className="tile-category">{course.category}</span>
      <span className="tile-initial" aria-hidden="true">{course.title.charAt(0).toUpperCase()}</span>
    </div>
    <div className="tile-body">
      {/* The title link stretches over the whole tile, so the tile still opens
          the course; the learner count is its own link and sits above it. */}
      <h3><Link className="stretched-link" href={`/admin/courses/${course.id}`}>{course.title}</Link></h3>
      <p className="muted">{course.durationMinutes} minutes · {course.companies.map((c) => c.company.name).join(", ")}</p>
      <p className="muted">{course._count.contents} uploads · <Link className="count-link" href={`/admin/courses/${course.id}/learners`} title="See who is enrolled">{course._count.enrollments} learners</Link></p>
      {!course.teachers.length && <p className="muted">No teacher assigned yet.</p>}
      <div className="tile-foot">
        <span className={`status-pill${course.status === "PUBLISHED" ? " status-completed" : ""}`}>{course.status.replaceAll("_", " ")}</span>
        {!course.isActive && <span className="status-pill">Inactive</span>}
      </div>
    </div>
  </div></CompactCourseTile>;

  return <main className="container">
    <AdminHero icon={BookOpen} title="Courses" subtitle="Create, publish and manage every course, its teachers and its learners." />
    <div className="two-col">
      <section className="card">
        <h2>Course catalogue</h2>
        <CourseSearch empty="No courses created." courses={courses.map((course) => ({
          id: course.id,
          inactive: !course.isActive,
          text: [course.title, course.category, course.status.replaceAll("_", " "), ...course.companies.map((item) => item.company.name), ...course.teachers.map((item) => item.user.employee?.name ?? item.user.email)].join(" "),
          card: card(course),
        }))} />
      </section>

      <aside>
        <div className="card">
          <h2>Create with AI</h2>
          <p className="muted">Describe a course in English or Hindi and the AI drafts it: modules, quiz questions and all, for a teacher to review.</p>
          <p><Link className="button" href="/teacher/courses/ai">Create a course with AI</Link></p>
        </div>
        <CollapsibleCard title="Create course" summary="add a draft course">
        {!companies.length ? <p>Import employees first so companies are available.</p> : <ActionForm action={createCourse} submitLabel="Create draft course">
          <label>Type of course
            <select name="kind" defaultValue="STANDARD">
              <option value="STANDARD">Standard — documents, videos, YouTube links</option>
              <option value="SCORM">SCORM package — a ready-made course with its own test</option>
              <option value="ILT">Instructor-led — live online sessions</option>
            </select>
          </label>
          <label>Course title<input name="title" required /></label>
          <label>Category<input name="category" required /></label>
          <label>Description<textarea name="description" required /></label>
          <div className="form-row">
            <label>Duration (minutes)<input name="durationMinutes" type="number" min="1" defaultValue="60" /></label>
            <label>Pass percentage<input name="passPercentage" type="number" min="1" max="100" defaultValue="70" /></label>
          </div>
          <label>AI token allowance<input name="aiTokenLimit" type="number" min="0" defaultValue="50000" /></label>
          <fieldset>
            <legend>Assigned teachers (optional)</legend>
            {teachers.length ? teachers.map((teacher) => <label className="checkbox" key={teacher.id}>
              <input type="checkbox" name="teacherIds" value={teacher.id} />{teacher.employee?.name ?? teacher.email}
            </label>) : <p className="muted">No teachers are available yet. You can assign teachers later.</p>}
          </fieldset>
          <fieldset>
            <legend>Applicable companies</legend>
            {companies.map((company) => <label className="checkbox" key={company.id}>
              <input type="checkbox" name="companyIds" value={company.id} />{company.name}
            </label>)}
          </fieldset>
          <label className="checkbox"><input type="checkbox" name="certificateEnabled" defaultChecked />Certificate enabled</label>
          <label className="checkbox"><input type="checkbox" name="leaderboardEnabled" defaultChecked />Leaderboard enabled</label>
        </ActionForm>}
        </CollapsibleCard>
      </aside>
    </div>
  </main>;
}
