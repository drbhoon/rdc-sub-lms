"use client";

import { Search } from "lucide-react";
import { useState } from "react";
import { requestEnrollment } from "@/actions/enrollment-requests";
import { ActionForm } from "@/components/action-form";
import { withBase } from "@/lib/base-path";

export type RequestableCourse = {
  id: string;
  title: string;
  category: string;
  minutes: number;
  description: string;
  cover: string;
  /** enrolled: already a learner on it; pending: an old request from before joining was automatic; open: can be joined. */
  state: "enrolled" | "pending" | "open";
  /** A request that was declined: they can ask again. */
  declinedNote?: string | null;
  declined?: boolean;
};

/** Every published course, with a search box; "Join" opens a short optional reason box and enrols them at once. Courses already joined or asked for are marked, not hidden. */
export function CourseRequestList({ courses }: { courses: RequestableCourse[] }) {
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = courses.filter((course) => words.every((word) => `${course.title} ${course.category} ${course.description}`.toLowerCase().includes(word)));

  return <>
    <div className="course-search" role="search">
      <Search size={18} aria-hidden="true" />
      <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search all courses by name, category or topic" aria-label="Search courses" maxLength={100} />
      <span className="muted" role="status">{words.length ? `${shown.length} of ${courses.length}` : `${courses.length} courses`}</span>
    </div>
    <div className="request-list">
      {shown.map((course) => <div className="request-row" key={course.id}>
        <span className="compact-swatch" style={{ background: course.cover }} aria-hidden="true" />
        <div className="request-text">
          <strong>{course.category} - {course.title}</strong>
          <span className="muted">{course.minutes} minutes · {course.description.length > 160 ? `${course.description.slice(0, 160)}...` : course.description}</span>
          {course.declined && course.state === "open" && <span className="muted">Your last request was not approved{course.declinedNote ? `: ${course.declinedNote.replace(/[.!?]*$/, ".")}` : "."} You can ask again.</span>}
        </div>
        {course.state === "enrolled" && <a className="button small secondary" href={withBase(`/learn/courses/${course.id}`)}>Enrolled - open</a>}
        {course.state === "pending" && <span className="status-pill">Waiting for approval</span>}
        {course.state === "open" && <details className="request-ask">
          <summary className="button small">Join</summary>
          <ActionForm action={requestEnrollment} submitLabel="Join course" buttonClassName="small">
            <input type="hidden" name="courseId" value={course.id} />
            <label>Why do you want this course? (optional)<input name="reason" maxLength={500} /></label>
          </ActionForm>
        </details>}
      </div>)}
      {!shown.length && <p>{words.length ? `No course matches "${query.trim()}".` : "There is no published course right now."}</p>}
    </div>
  </>;
}
