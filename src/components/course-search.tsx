"use client";

import { Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import { InactiveCourses } from "@/components/inactive-courses";

/** `text` is what the search looks in: the title, category, companies, teachers and status. */
export type SearchableCourse = { id: string; text: string; inactive: boolean; card: ReactNode };

/**
 * The course list with a search box that narrows it as you type. The cards are built on the server and handed in.
 * While searching, inactive courses that match are listed too (they carry their own "Inactive" mark), so a course is
 * found wherever it is kept.
 */
export function CourseSearch({ courses, empty }: { courses: SearchableCourse[]; empty: string }) {
  const [query, setQuery] = useState("");
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const active = courses.filter((course) => !course.inactive);
  const inactive = courses.filter((course) => course.inactive);
  const found = words.length ? [...active, ...inactive].filter((course) => words.every((word) => course.text.toLowerCase().includes(word))) : active;

  return <>
    {courses.length > 0 && <div className="course-search" role="search">
      <Search size={18} aria-hidden="true" />
      <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search courses by name, category, company or teacher" aria-label="Search courses" maxLength={100} />
      {words.length > 0 && <span className="muted" role="status">{found.length} of {courses.length}</span>}
    </div>}
    {!words.length && <InactiveCourses count={inactive.length}>{inactive.map((course) => course.card)}</InactiveCourses>}
    <div className="compact-grid">
      {found.map((course) => course.card)}
      {!found.length && <p>{words.length ? `No course matches "${query.trim()}".` : courses.length ? "No active courses." : empty}</p>}
    </div>
  </>;
}
