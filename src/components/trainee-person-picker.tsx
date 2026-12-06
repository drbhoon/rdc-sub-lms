"use client";

import { useMemo, useState } from "react";

export type Person = { employee_code: string; employee_name: string; designation?: string | null; location?: string | null; official_email_id?: string | null };

/** Type a name or code; pick from the employee master. `people` is the whole master. */
export function PersonPicker({ people, value, onChange, exclude, placeholder = "Type name or code…", needsEmail = true }: {
  people: Person[]; value: string; onChange: (code: string) => void; exclude?: string; placeholder?: string; needsEmail?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const chosen = value ? people.find((p) => p.employee_code === value) : null;
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 2) return [];
    return people.filter((p) => p.employee_code !== exclude).filter((p) => p.employee_name?.toLowerCase().includes(q) || p.employee_code?.toLowerCase().includes(q)).slice(0, 8);
  }, [query, people, exclude]);

  if (chosen && !open) {
    return <div className="who tr-picker">
      <span>{chosen.employee_name} <span className="muted">({chosen.employee_code})</span></span>
      {needsEmail && !chosen.official_email_id && <span className="tr-red">no e-mail</span>}
      <button type="button" className="tr-link-button" onClick={() => { setOpen(true); setQuery(""); }}>change</button>
    </div>;
  }
  return <div className="tr-picker">
    <input autoFocus={open} value={query} placeholder={placeholder} onChange={(e) => setQuery(e.target.value)} onBlur={() => setTimeout(() => setOpen(false), 150)} />
    {matches.length > 0 && <ul>
      {matches.map((p) => <li key={p.employee_code}>
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(p.employee_code); setQuery(""); setOpen(false); }}>
          {p.employee_name} <span className="muted">({p.employee_code})</span>
          <span className="muted" style={{ display: "block", fontSize: ".8rem" }}>{[p.designation, p.location].filter(Boolean).join(" · ")}</span>
        </button>
      </li>)}
    </ul>}
  </div>;
}
