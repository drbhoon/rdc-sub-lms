"use client";

import { Send } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/components/trainee-report-client";
import { PersonPicker, type Person } from "@/components/trainee-person-picker";
import { istYmdIn, lastMonthLabel, type Track } from "@/lib/trainee-report-rules";

// ── The /master filter panel, as on hr.rdcc.ai/master ────────────────────────────────────────────────────────────────

type Filters = { source: string; q: string; location: string[]; designation: string[]; company: string[]; cost_centre: string[]; doj_from: string; doj_to: string; dob_from: string; dob_to: string };
const NO_FILTERS: Filters = { source: "", q: "", location: [], designation: [], company: [], cost_centre: [], doj_from: "", doj_to: "", dob_from: "", dob_to: "" };
type Options = { locations?: string[]; designations?: string[]; companies?: string[]; costCentres?: string[] };
const FACETS: { name: "location" | "designation" | "company" | "cost_centre"; label: string; from: keyof Options }[] = [
  { name: "location", label: "Location", from: "locations" },
  { name: "designation", label: "Designation", from: "designations" },
  { name: "company", label: "Company", from: "companies" },
  { name: "cost_centre", label: "Cost centre", from: "costCentres" },
];
const DATES = ["doj_from", "doj_to", "dob_from", "dob_to"] as const;

const countFilters = (f: Filters) => FACETS.reduce((n, { name }) => n + f[name].length, 0) + (f.q.trim() ? 1 : 0) + (f.source ? 1 : 0) + DATES.filter((k) => f[k]).length;

function filterQuery(f: Filters) {
  const params = new URLSearchParams();
  if (f.q.trim()) params.set("q", f.q.trim());
  if (f.source) params.set("source", f.source);
  for (const { name } of FACETS) for (const v of f[name]) params.append(name, v);
  for (const k of DATES) if (f[k]) params.set(k, f[k]);
  return params.toString();
}

function FacetFilter({ label, options, selected, onChange }: { label: string; options: string[]; selected: string[]; onChange: (v: string[]) => void }) {
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = q ? options.filter((o) => o.toLowerCase().includes(q)) : options;
    // Ticked values stay visible even when the search would hide them.
    return [...options.filter((o) => selected.includes(o) && !matches.includes(o)), ...matches];
  }, [query, options, selected]);
  const toggle = (o: string) => onChange(selected.includes(o) ? selected.filter((v) => v !== o) : [...selected, o]);
  return <div className="tr-filter">
    <div className="tr-filter-head">
      <span>{label}</span>
      {selected.length > 0 ? <button type="button" className="tr-link-button" onClick={() => onChange([])}>{selected.length} selected ✕</button> : <span className="muted">{options.length}</span>}
    </div>
    <div style={{ padding: ".5rem .6rem 0" }}><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${label.toLowerCase()}…`} /></div>
    <ul>
      {shown.length === 0 ? <li className="muted" style={{ padding: ".6rem", textAlign: "center" }}>No match</li> : shown.map((o) => <li key={o}>
        <label><input type="checkbox" checked={selected.includes(o)} onChange={() => toggle(o)} aria-label={`${label}: ${o}`} /><span>{o}</span></label>
      </li>)}
    </ul>
  </div>;
}

type Pick = { code: string; supervisor_code: string; hr_spoc_code: string };

/** A new cycle (cycle = null), or "add trainees" to an existing one. Only employee codes are sent; the server looks everyone up in the master. */
export function TraineeCycleBuilder({ track, cycle = null, existingCodes = [] }: { track: Track; cycle?: { id: string; periodLabel: string } | null; existingCodes?: string[] }) {
  const router = useRouter();
  const adding = Boolean(cycle);
  const [period, setPeriod] = useState(lastMonthLabel());
  const [submitBy, setSubmitBy] = useState(istYmdIn(7));
  const [reviewBy, setReviewBy] = useState(istYmdIn(14));

  const [options, setOptions] = useState<Options>({});
  const [people, setPeople] = useState<Person[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [applied, setApplied] = useState<Filters>(NO_FILTERS);
  const [results, setResults] = useState<Person[] | null>(null);
  const [applying, setApplying] = useState(false);

  const [picked, setPicked] = useState<Pick[]>([]);
  const [bulkSupervisor, setBulkSupervisor] = useState("");
  const [bulkSpoc, setBulkSpoc] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [opts, all] = await Promise.all([
          api<Options>("/api/trainee-reports/master/filter-options"),
          api<{ employees: Person[] }>("/api/trainee-reports/master/employees"),
        ]);
        if (cancelled) return;
        setOptions(opts);
        setPeople(all.employees);
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Could not load the employee master.");
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const byCode = useMemo(() => new Map(people.map((p) => [p.employee_code, p])), [people]);
  const already = useMemo(() => new Set(existingCodes), [existingCodes]);
  const shown = (results ?? people).filter((p) => !already.has(p.employee_code));
  const pickedSet = new Set(picked.map((p) => p.code));

  async function applyFilters() {
    setApplying(true);
    setError(null);
    try {
      const { employees } = await api<{ employees: Person[] }>(`/api/trainee-reports/master/employees?${filterQuery(draft)}`);
      setResults(employees);
      setApplied(draft);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not filter the employees.");
    } finally {
      setApplying(false);
    }
  }
  function clearFilters() { setDraft(NO_FILTERS); setApplied(NO_FILTERS); setResults(null); }

  const blank = (code: string): Pick => ({ code, supervisor_code: "", hr_spoc_code: "" });
  const toggle = (code: string) => setPicked((list) => (list.some((p) => p.code === code) ? list.filter((p) => p.code !== code) : [...list, blank(code)]));
  const allShownPicked = shown.length > 0 && shown.every((p) => pickedSet.has(p.employee_code));
  const toggleAllShown = () => setPicked((list) => {
    if (allShownPicked) { const drop = new Set(shown.map((p) => p.employee_code)); return list.filter((p) => !drop.has(p.code)); }
    const have = new Set(list.map((p) => p.code));
    return [...list, ...shown.filter((p) => !have.has(p.employee_code)).map((p) => blank(p.employee_code))];
  });
  const setRole = (code: string, field: "supervisor_code" | "hr_spoc_code", value: string) => setPicked((list) => list.map((p) => (p.code === code ? { ...p, [field]: value } : p)));
  /** Fills one role for everyone who does not have it yet (never the trainee themselves). */
  const applyBulk = (field: "supervisor_code" | "hr_spoc_code", value: string) => { if (value) setPicked((list) => list.map((p) => (p[field] || p.code === value ? p : { ...p, [field]: value }))); };

  const missingSupervisor = picked.filter((p) => !p.supervisor_code).length;
  const missingSpoc = picked.filter((p) => !p.hr_spoc_code).length;
  const noEmail = picked.filter((p) => !byCode.get(p.code)?.official_email_id).length;

  async function send() {
    setError(null);
    if (!picked.length) return setError("Select at least one trainee.");
    if (missingSupervisor) return setError(`Assign a supervisor to every trainee (${missingSupervisor} still without one).`);
    if (missingSpoc) return setError(`Assign an HR SPOC to every trainee (${missingSpoc} still without one).`);
    setSending(true);
    try {
      if (cycle) {
        await api(`/api/trainee-reports/cycles/${cycle.id}/trainees`, { method: "POST", body: { trainees: picked } });
        router.push(`/admin/assessments/${track}/${cycle.id}`);
      } else {
        const { id } = await api<{ id: string }>("/api/trainee-reports/cycles", { method: "POST", body: { track, period_label: period, submit_by: submitBy, review_by: reviewBy, trainees: picked } });
        router.push(`/admin/assessments/${track}/${id}`);
      }
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the links.");
      setSending(false);
    }
  }

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const appliedCount = countFilters(applied);

  return <div style={{ display: "grid", gap: "1.25rem" }}>
    {!adding && <section className="card">
      <div className="form-row">
        <label>Report month<input value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="e.g. September 2026" /></label>
        <label>Last date for trainees to upload<input type="date" value={submitBy} onChange={(e) => setSubmitBy(e.target.value)} />
          <span className="muted" style={{ fontWeight: 400 }}>The link closes at the end of this day. AI evaluation runs after it.</span></label>
        <label>Last date for supervisors to rate<input type="date" value={reviewBy} onChange={(e) => setReviewBy(e.target.value)} />
          <span className="muted" style={{ fontWeight: 400 }}>Reminders go out 2 days before each date.</span></label>
      </div>
    </section>}

    {loadError ? <p className="tr-note is-error">Could not load the employee master: {loadError}</p> : <form className="card" onSubmit={(e) => { e.preventDefault(); void applyFilters(); }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", alignItems: "end" }}>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ fontWeight: 700, marginBottom: ".3rem" }}>Employees</legend>
          <div className="tr-segment">
            {[{ value: "", label: "All" }, { value: "onroll", label: "On roll" }, { value: "offroll", label: "Off roll / third party" }].map((o) => <label key={o.value || "all"}>
              <input type="radio" name="source" value={o.value} checked={draft.source === o.value} onChange={() => set("source", o.value)} /><span>{o.label}</span>
            </label>)}
          </div>
        </fieldset>
        <label style={{ flex: "1 1 240px" }}>Search name or code<input value={draft.q} onChange={(e) => set("q", e.target.value)} placeholder="e.g. Gurumurthy or G00064" /></label>
        <div className="button-row" style={{ display: "flex", gap: ".5rem" }}>
          <button disabled={applying}>{applying ? "Applying…" : "Apply filters"}</button>
          {(appliedCount > 0 || countFilters(draft) > 0) && <button type="button" className="secondary" onClick={clearFilters}>Clear all</button>}
        </div>
      </div>
      <div className="tr-facets">
        {FACETS.map(({ name, label, from }) => <FacetFilter key={name} label={label} options={options[from] ?? []} selected={draft[name]} onChange={(v) => set(name, v)} />)}
        <div className="tr-filter" style={{ padding: ".7rem", gap: ".6rem" }}>
          {([["doj", "Date of joining", "Tenure, e.g. the 2025 intake"], ["dob", "Date of birth", "Age band"]] as const).map(([prefix, label, hint]) => <fieldset key={prefix} style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontWeight: 700 }}>{label}</legend>
            <input type="date" value={draft[`${prefix}_from`]} aria-label={`${label} from`} onChange={(e) => set(`${prefix}_from`, e.target.value)} />
            <input type="date" value={draft[`${prefix}_to`]} aria-label={`${label} to`} onChange={(e) => set(`${prefix}_to`, e.target.value)} style={{ marginTop: ".3rem" }} />
            <span className="muted" style={{ fontSize: ".78rem" }}>{hint}</span>
          </fieldset>)}
        </div>
      </div>
      <p className="muted">{appliedCount > 0 ? `${appliedCount} filter${appliedCount === 1 ? "" : "s"} applied: ${shown.length} matching. Leave a box untouched to include everyone.` : "Leave a box untouched to include everyone. Employees with no recorded date fall outside a date range."}</p>
    </form>}

    <section className="card" style={{ padding: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", padding: ".8rem 1rem", borderBottom: "1px solid #e3e8f0", fontWeight: 700 }}>
        <span>{!loaded ? "Loading employees…" : `${shown.length} employees shown`}</span>
        {shown.length > 0 && <button type="button" className="tr-link-button" onClick={toggleAllShown}>{allShownPicked ? "Untick all shown" : `Tick all ${shown.length} shown`}</button>}
      </div>
      <div className="tr-scroll"><table className="tr-table">
        <thead><tr><th style={{ width: 40 }} /><th>Code</th><th>Name</th><th>Designation</th><th>Location</th></tr></thead>
        <tbody>
          {shown.slice(0, 500).map((p) => <tr key={p.employee_code} onClick={() => toggle(p.employee_code)} style={{ cursor: "pointer", background: pickedSet.has(p.employee_code) ? "#eef7f1" : undefined }}>
            <td><input type="checkbox" readOnly checked={pickedSet.has(p.employee_code)} aria-label={`Select ${p.employee_name}`} /></td>
            <td className="muted">{p.employee_code}</td><td>{p.employee_name}</td><td className="muted">{p.designation}</td><td className="muted">{p.location}</td>
          </tr>)}
        </tbody>
      </table></div>
      {shown.length > 500 && <p className="muted" style={{ textAlign: "center" }}>Showing the first 500: narrow the filters to see the rest.</p>}
    </section>

    <section className="card">
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "1rem", alignItems: "end" }}>
        <div>
          <h3 style={{ margin: 0 }}>Selected trainees ({picked.length})</h3>
          <p className="muted" style={{ margin: ".2rem 0 0" }}>Every trainee needs a supervisor and an HR SPOC from the employee master.</p>
        </div>
        {picked.length > 0 && <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", alignItems: "end" }}>
          {([["supervisor_code", "Same supervisor for everyone still without one", bulkSupervisor, setBulkSupervisor], ["hr_spoc_code", "Same HR SPOC for everyone still without one", bulkSpoc, setBulkSpoc]] as const).map(([field, label, value, setValue]) => <div key={field} style={{ display: "flex", gap: ".5rem", alignItems: "end" }}>
            <div style={{ width: 260 }}><span className="muted" style={{ fontSize: ".8rem" }}>{label}</span><PersonPicker people={people} value={value} onChange={setValue} needsEmail={field === "supervisor_code"} /></div>
            <button type="button" className="secondary tr-small" disabled={!value} onClick={() => applyBulk(field, value)}>Apply</button>
          </div>)}
        </div>}
      </div>
      {picked.length === 0 ? <p className="muted" style={{ textAlign: "center", padding: "1.5rem 0" }}>Tick trainees in the list above.</p> : <div className="table-wrap" style={{ marginTop: "1rem" }}><table className="tr-table">
        <thead><tr><th>Trainee</th><th>Location</th><th style={{ width: "28%" }}>Supervisor</th><th style={{ width: "28%" }}>HR SPOC</th><th /></tr></thead>
        <tbody>
          {picked.map(({ code, supervisor_code, hr_spoc_code }) => {
            const p = byCode.get(code);
            return <tr key={code}>
              <td>{p?.employee_name || code} <span className="muted">({code})</span>{p && !p.official_email_id && <span className="tr-red"> · no e-mail in master</span>}</td>
              <td className="muted">{p?.location}</td>
              <td><PersonPicker people={people} value={supervisor_code} exclude={code} onChange={(v) => setRole(code, "supervisor_code", v)} /></td>
              <td><PersonPicker people={people} value={hr_spoc_code} exclude={code} needsEmail={false} onChange={(v) => setRole(code, "hr_spoc_code", v)} /></td>
              <td><button type="button" className="tr-link-button tr-red" title="Remove" onClick={() => toggle(code)}>✕</button></td>
            </tr>;
          })}
        </tbody>
      </table></div>}
    </section>

    {error && <p className="tr-note is-error" role="alert">{error}</p>}
    <div style={{ display: "flex", justifyContent: "flex-end", gap: ".75rem", alignItems: "center" }}>
      {noEmail > 0 && <span className="tr-red">{noEmail} selected trainee(s) have no e-mail and cannot receive a link.</span>}
      <button onClick={() => void send()} disabled={sending || !picked.length}>
        <Send size={16} aria-hidden="true" /> {sending ? "Sending…" : adding ? `Add ${picked.length} and send their links` : `Send links to ${picked.length} trainee${picked.length === 1 ? "" : "s"}`}
      </button>
    </div>
  </div>;
}
