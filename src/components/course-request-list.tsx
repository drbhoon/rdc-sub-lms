"use client";

import { Search } from "lucide-react";
import { useState } from "react";
import { requestEnrollment } from "@/actions/enrollment-requests";
import { ActionForm } from "@/components/action-form";

export type RequestableCourse = {
  id: string;
  title: string;
  category: string;
  minutes: number;
  description: string;
  cover: string;
  /** A request that was declined: they can ask again. */
  declinedNote?: string | null;
  declined?: boolean;
};

/** Every course an employee can ask for, with a search box; "Request" opens a short reason box and sends it. */
export function CourseRequestList({ courses }: { courses: RequestableCourse[] }) {
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = courses.filter((course) => words.every((word) => `${course.title} ${course.category} ${course.description}`.toLowerCase().includes(word)));

  return <>
    <div className="course-search" role="search">
      <Search size={18} aria-hidden="true" />
      <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search courses by name or category" aria-label="Search courses" maxLength={100} />
      {words.length > 0 && <span className="muted" role="status">{shown.length} of {courses.length}</span>}
    </div>
    <div className="request-list">
      {shown.map((course) => <div className="request-row" key={course.id}>
        <span className="compact-swatch" style={{ background: course.cover }} aria-hidden="true" />
        <div className="request-text">
          <strong>{course.category} - {course.title}</strong>
          <span className="muted">{course.minutes} minutes · {course.description.length > 160 ? `${course.description.slice(0, 160)}...` : course.description}</span>
          {course.declined && <span className="muted">Your last request was not approved{course.declinedNote ? `: ${course.declinedNote.replace(/[.!?]*$/, ".")}` : "."} You can ask again.</span>}
        </div>
        <details className="request-ask">
          <summary className="button small">Request</summary>
          <ActionForm action={requestEnrollment} submitLabel="Send request" buttonClassName="small">
            <input type="hidden" name="courseId" value={course.id} />
            <label>Why do you want this course? (optional)<input name="reason" maxLength={500} /></label>
          </ActionForm>
        </details>
      </div>)}
      {!shown.length && <p>{words.length ? `No course matches "${query.trim()}".` : "There is no other course to request right now."}</p>}
    </div>
  </>;
}
