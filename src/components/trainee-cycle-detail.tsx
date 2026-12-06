"use client";

import { Bell, Copy, Download, FileText, Flag, Mail, Play, RefreshCw, Trash2, Upload, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { PersonPicker, type Person } from "@/components/trainee-person-picker";
import { api, fileForm, fmtDate, fmtDateTime } from "@/components/trainee-report-client";
import { withBase } from "@/lib/base-path";
import { ACCEPT_ATTRIBUTE, CYCLE_STATUS, MAX_FILE_MB, RATING_LABEL, TRACK_NAME, flagLine, istYmd, istYmdIn, isTrack, type ReportFlag } from "@/lib/trainee-report-rules";

type Cycle = { id: string; track: string; periodLabel: string; submitBy: string; reviewBy: string; status: string };
type Assignment = {
  id: string; traineeCode: string; traineeName: string; traineeEmail: string; traineeLocation: string | null;
  supervisorCode: string; supervisorName: string; supervisorEmail: string; hrSpocCode: string | null; hrSpocName: string | null;
  reopenUntil: string | null; invitedAt: string | null; inviteError: string | null; fileName: string | null; submittedAt: string | null; submittedBy: string | null;
  evalStatus: string; evalError: string | null; aiPercent: number | null; flags: ReportFlag[];
  supervisorRating: number | null; supervisorComments: string | null; supervisorRemindedAt: string | null; resultsSentAt: string | null; resultsError: string | null;
};
type Supervisor = { id: string; supervisorName: string; notifyError: string | null };
type Data = { cycle: Cycle; supervisors: Supervisor[]; assignments: Assignment[] };
type Note = { text: string; isError: boolean };

function Modal({ title, onClose, wide, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  return <div className="tr-modal-back" onClick={onClose}>
    <div className={`tr-modal${wide ? " wide" : ""}`} role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
      <div className="tr-modal-head"><h3>{title}</h3><button type="button" className="secondary tr-small" onClick={onClose}>Close</button></div>
      <div className="tr-modal-body">{children}</div>
    </div>
  </div>;
}

function FlagList({ flags }: { flags: ReportFlag[] }) {
  const [open, setOpen] = useState<number | null>(null);
  return <div>
    {flags.map((f, i) => <div key={i} className="tr-flag">
      <div style={{ display: "flex", flexWrap: "wrap", gap: ".5rem", alignItems: "center" }}>
        <span className={`tr-sev ${f.severity}`}>{f.severity}</span>
        <strong>{f.kind === "repeat" ? "Repeats an earlier report" : "Copying"}</strong>
        <span className="muted">— {flagLine(f)}</span>
      </div>
      {f.explanation && <p style={{ margin: ".5rem 0 0" }}>{f.explanation}</p>}
      {f.passages?.length > 0 && <button type="button" className="tr-link-button" style={{ marginTop: ".4rem" }} onClick={() => setOpen(open === i ? null : i)}>{open === i ? "Hide" : "Show"} matching passages</button>}
      {open === i && f.passages.map((p, j) => <blockquote key={j}>“{p.text}” <span className="muted">({p.words} words)</span></blockquote>)}
    </div>)}
  </div>;
}

function UploadStatus({ a }: { a: Assignment }) {
  if (a.submittedAt) return <div><span className="success">Uploaded</span> <span className="sub">{fmtDateTime(a.submittedAt)}{a.submittedBy?.startsWith("hr:") ? " · by HR" : ""}</span></div>;
  if (a.inviteError) return <span className="tr-red" title={a.inviteError}>Link not sent</span>;
  if (!a.invitedAt) return <span className="muted">Sending link…</span>;
  return <div><span className="muted">Not yet</span>{a.reopenUntil && <span className="sub">reopened to {fmtDate(a.reopenUntil)}</span>}</div>;
}

function AiStatus({ a, status }: { a: Assignment; status: string }) {
  if (!a.submittedAt) return <span className="muted">—</span>;
  if (a.evalStatus === "done") return <strong style={{ color: "#c2410c" }}>{Number(a.aiPercent)}%</strong>;
  if (a.evalStatus === "failed") return <span className="tr-red" title={a.evalError ?? ""}>Failed</span>;
  return <span className="muted">{status === "collecting" ? "after last date" : "evaluating…"}</span>;
}

/** Secondary actions for one trainee, shown when the row is expanded. */
function RowActions({ a, cycle, people, onChanged, setNote }: { a: Assignment; cycle: Cycle; people: Person[]; onChanged: () => void; setNote: (text: string | null, isError?: boolean) => void }) {
  const [reopenDate, setReopenDate] = useState(istYmdIn(3));
  const [supervisor, setSupervisor] = useState("");
  const [spoc, setSpoc] = useState("");
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const base = `/api/trainee-reports/cycles/${cycle.id}/trainees/${a.id}`;

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try { await fn(); if (done) setNote(done); onChanged(); } catch (err) { setNote(err instanceof Error ? err.message : "That did not work.", true); } finally { setBusy(false); }
  };

  // The clipboard can be refused (an old browser, a page not on https); then the link is shown to copy by hand.
  const copyLink = async () => {
    setBusy(true);
    try {
      const { link } = await api<{ link: string }>(`${base}/link`);
      try { await navigator.clipboard.writeText(link); setNote(`Link for ${a.traineeName} copied. It opens their upload page: share it only with them.`); } catch { window.prompt(`Copy the link for ${a.traineeName}:`, link); }
    } catch (err) { setNote(err instanceof Error ? err.message : "Could not get the link.", true); } finally { setBusy(false); }
  };

  const uploadFor = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > MAX_FILE_MB * 1024 * 1024) return setNote(`The file is larger than ${MAX_FILE_MB} MB.`, true);
    void run(() => api(`${base}/upload`, { method: "POST", form: fileForm(file) }), `Uploaded ${file.name} for ${a.traineeName}.`);
  };

  return <div className="tr-expand">
    <div className="stack">
      <h4>Upload</h4>
      <button type="button" className="secondary tr-small" disabled={busy} onClick={() => fileRef.current?.click()}><Upload size={14} aria-hidden="true" /> Upload on trainee&apos;s behalf</button>
      <input ref={fileRef} type="file" accept={ACCEPT_ATTRIBUTE} hidden onChange={uploadFor} />
      <div style={{ display: "flex", gap: ".5rem" }}>
        <input type="date" value={reopenDate} min={istYmdIn(0)} onChange={(e) => setReopenDate(e.target.value)} />
        <button type="button" className="secondary tr-small" disabled={busy} onClick={() => void run(() => api(`${base}/reopen`, { method: "POST", body: { until: reopenDate } }), `Link reopened for ${a.traineeName} until ${fmtDate(reopenDate)}; they have been e-mailed.`)}>Reopen link</button>
      </div>
      <div style={{ display: "flex", gap: ".5rem", flexWrap: "wrap" }}>
        <button type="button" className="secondary tr-small" disabled={busy} onClick={() => void run(() => api(`${base}/resend-invite`, { method: "POST" }), `Link re-sent to ${a.traineeEmail}.`)}><Mail size={14} aria-hidden="true" /> Re-send link</button>
        <button type="button" className="secondary tr-small" disabled={busy} onClick={() => void copyLink()}><Copy size={14} aria-hidden="true" /> Copy link</button>
      </div>
    </div>
    <div className="stack">
      <h4>Supervisor</h4>
      <span className="muted">{a.supervisorName} ({a.supervisorCode}) · {a.supervisorEmail}</span>
      <PersonPicker people={people} value={supervisor} exclude={a.traineeCode} onChange={setSupervisor} placeholder="Change to… (name or code)" />
      <button type="button" className="secondary tr-small" disabled={busy || !supervisor || !people.length} onClick={() => void run(() => api(base, { method: "PATCH", body: { supervisor_code: supervisor } }), "Supervisor changed.")}>Change supervisor</button>
      <h4 style={{ marginTop: ".5rem" }}>HR SPOC</h4>
      <span className="muted">{a.hrSpocName ? `${a.hrSpocName} (${a.hrSpocCode})` : "Not set"}</span>
      <PersonPicker people={people} value={spoc} exclude={a.traineeCode} needsEmail={false} onChange={setSpoc} placeholder={a.hrSpocName ? "Change to… (name or code)" : "Set HR SPOC… (name or code)"} />
      <button type="button" className="secondary tr-small" disabled={busy || !spoc || !people.length} onClick={() => void run(() => api(base, { method: "PATCH", body: { hr_spoc_code: spoc } }), "HR SPOC updated.")}>{a.hrSpocName ? "Change HR SPOC" : "Set HR SPOC"}</button>
      {a.supervisorComments && <p className="muted" style={{ whiteSpace: "pre-wrap" }}><strong>Comments:</strong> {a.supervisorComments}</p>}
    </div>
    <div className="stack">
      <h4>Evaluation</h4>
      {a.evalError && <span className="tr-red">{a.evalError}</span>}
      {cycle.status === "reviewing" && a.submittedAt && <button type="button" className="secondary tr-small" disabled={busy} onClick={() => void run(() => api(`${base}/re-evaluate`, { method: "POST" }), `Re-evaluating ${a.traineeName}…`)}><RefreshCw size={14} aria-hidden="true" /> Re-run AI evaluation</button>}
      {a.resultsError && <span className="tr-red">Results e-mail failed: {a.resultsError}</span>}
      <button type="button" className="danger tr-small" disabled={busy} onClick={() => { if (window.confirm(`Remove ${a.traineeName} from this cycle? Their upload and evaluation will be deleted.`)) void run(() => api(base, { method: "DELETE" }), `${a.traineeName} removed.`); }}><Trash2 size={14} aria-hidden="true" /> Remove from cycle</button>
    </div>
  </div>;
}

export function TraineeCycleDetail({ cycleId }: { cycleId: string }) {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNoteState] = useState<Note | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [modal, setModal] = useState<{ kind: "report" | "flags" | "results" | "dates"; a?: Assignment } | null>(null);
  const [reportHtml, setReportHtml] = useState<string | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [busy, setBusy] = useState(false);
  const [lastAction, setLastAction] = useState(0);
  const [tick, setTick] = useState(0);

  const setNote = useCallback((text: string | null, isError = false) => setNoteState(text ? { text, isError } : null), []);
  const load = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let off = false;
    api<Data>(`/api/trainee-reports/cycles/${cycleId}`).then((d) => { if (!off) { setData(d); setError(null); } }).catch((e) => { if (!off) setError(e instanceof Error ? e.message : "Could not load the cycle."); });
    return () => { off = true; };
  }, [cycleId, tick]);

  useEffect(() => { api<{ employees: Person[] }>("/api/trainee-reports/master/employees").then((d) => setPeople(d.employees)).catch(() => {}); }, []);

  // Keep the screen live while background work is running: evaluation, links still going out, or anything HR triggered in the last few minutes.
  useEffect(() => {
    if (!data) return undefined;
    const pendingInvites = data.assignments.some((a) => !a.invitedAt && !a.inviteError);
    const pendingEval = data.assignments.some((a) => a.submittedAt && a.evalStatus !== "done" && a.evalStatus !== "failed" && data.cycle.status === "reviewing");
    const live = data.cycle.status === "evaluating" || pendingInvites || pendingEval || Date.now() - lastAction < 180_000;
    if (!live) return undefined;
    const timer = setTimeout(load, 8000);
    return () => clearTimeout(timer);
  }, [data, load, lastAction]);

  async function act<T>(fn: () => Promise<T>, done: string | ((out: T) => string)) {
    setBusy(true);
    try { const out = await fn(); setNote(typeof done === "function" ? done(out) : done); setLastAction(Date.now()); load(); return true; } catch (err) { setNote(err instanceof Error ? err.message : "That did not work.", true); return false; } finally { setBusy(false); }
  }

  async function openReport(a: Assignment) {
    setModal({ kind: "report", a });
    setReportHtml(null);
    try { setReportHtml((await api<{ html: string }>(`/api/trainee-reports/assignments/${a.id}/report-html`)).html); } catch (err) { setReportHtml(`<p style="color:#b91c1c">${err instanceof Error ? err.message : "Could not load the report."}</p>`); }
  }

  if (error && !data) return <p className="tr-note is-error">{error}</p>;
  if (!data) return <p className="muted">Loading…</p>;

  const { cycle, assignments, supervisors } = data;
  const track = isTrack(cycle.track) ? cycle.track : "ops";
  const count = (pred: (a: Assignment) => boolean) => assignments.filter(pred).length;
  const flagged = assignments.filter((a) => a.flags.length);
  const awaitingResults = count((a) => a.evalStatus === "done" && !a.resultsSentAt);
  const ratedAwaiting = count((a) => a.evalStatus === "done" && Boolean(a.supervisorRating) && !a.resultsSentAt);
  const status = CYCLE_STATUS[cycle.status] ?? CYCLE_STATUS.collecting;
  const supFailures = supervisors.filter((s) => s.notifyError);
  const cycleBase = `/api/trainee-reports/cycles/${cycle.id}`;

  return <div style={{ display: "grid", gap: "1.25rem" }}>
    <section className="card">
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: "1rem" }}>
        <div>
          <h2 style={{ margin: 0 }}>{TRACK_NAME[track]} — {cycle.periodLabel}</h2>
          <p className="muted" style={{ margin: ".3rem 0 0" }}>
            Trainees upload by <strong>{fmtDate(cycle.submitBy)}</strong> · Supervisors rate by <strong>{fmtDate(cycle.reviewBy)}</strong>{" "}
            <button type="button" className="tr-link-button" onClick={() => setModal({ kind: "dates" })}>change</button>
          </p>
        </div>
        <span className={`tr-status tone-${status.tone}`} style={{ alignSelf: "flex-start" }}>{status.label}</span>
      </div>

      <div className="stat-chips" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", marginTop: "1rem" }}>
        {([["Trainees", assignments.length], ["Uploaded", count((a) => Boolean(a.submittedAt))], ["AI evaluated", count((a) => a.evalStatus === "done")], ["Supervisor rated", count((a) => Boolean(a.supervisorRating))], ["Red flags", flagged.length]] as const).map(([label, n]) =>
          <div key={label} className={`stat-chip${label === "Red flags" && n ? " stat-chip-alert" : ""}`}><strong>{n}</strong><span>{label}</span></div>)}
      </div>

      <div className="tr-toolbar">
        <button type="button" className="secondary tr-small" disabled={!flagged.length} onClick={() => setModal({ kind: "flags" })}><Flag size={14} aria-hidden="true" /> Red flags ({flagged.length})</button>
        {cycle.status === "collecting" && <>
          <Link className="button secondary tr-small" href={`/admin/assessments/${track}/${cycle.id}/add`}><UserPlus size={14} aria-hidden="true" /> Add trainees</Link>
          <button type="button" className="secondary tr-small" disabled={busy} onClick={() => void act(() => api<{ sent: number }>(`${cycleBase}/remind`, { method: "POST", body: { who: "trainees" } }), (o) => `Reminder sent to ${o.sent} trainee(s) who have not uploaded.`)}><Bell size={14} aria-hidden="true" /> Remind trainees now</button>
          <button type="button" className="secondary tr-small" disabled={busy} onClick={() => { if (window.confirm("Evaluate now, before the last date? Trainees can still upload until the last date; anything uploaded later is evaluated as it arrives.")) void act(() => api(`${cycleBase}/evaluate`, { method: "POST" }), "Evaluation started."); }}><Play size={14} aria-hidden="true" /> Evaluate now</button>
        </>}
        {cycle.status === "reviewing" && <>
          <button type="button" className="secondary tr-small" disabled={busy} onClick={() => void act(() => api<{ sent: number; copiedTo: string | null }>(`${cycleBase}/remind`, { method: "POST", body: { who: "supervisors" } }), (o) => `Reminder sent to ${o.sent} supervisor(s) with reports still to rate.${o.copiedTo && o.sent ? ` A copy of each went to ${o.copiedTo}.` : ""}`)}><Bell size={14} aria-hidden="true" /> Remind supervisors now</button>
          <button type="button" className="tr-small" disabled={busy || !awaitingResults} onClick={() => setModal({ kind: "results" })}><Mail size={14} aria-hidden="true" /> Send results to trainees</button>
        </>}
        <a className="button secondary tr-small" href={withBase(`${cycleBase}/summary.xlsx`)}><Download size={14} aria-hidden="true" /> Excel summary</a>
        <button type="button" className="danger tr-small grow" disabled={busy} onClick={() => {
          if (window.prompt(`Type DELETE to remove the whole ${cycle.periodLabel} cycle, with every upload, evaluation and rating.`) === "DELETE") {
            void act(() => api(cycleBase, { method: "DELETE" }), "Deleted.").then((ok) => { if (ok) { router.push(`/admin/assessments/${track}`); router.refresh(); } });
          }
        }}><Trash2 size={14} aria-hidden="true" /> Delete cycle</button>
      </div>
      {supFailures.length > 0 && <p className="tr-red">E-mail to {supFailures.map((s) => s.supervisorName).join(", ")} failed: {supFailures[0].notifyError}</p>}
    </section>

    {note && <div className={`tr-note${note.isError ? " is-error" : ""}`} role={note.isError ? "alert" : "status"}><span>{note.text}</span><button type="button" onClick={() => setNote(null)} aria-label="Dismiss">✕</button></div>}

    <div className="table-wrap"><table className="tr-table">
      <thead><tr><th style={{ width: 36 }} /><th>Trainee</th><th>Supervisor / HR SPOC</th><th>Report</th><th>AI score</th><th>Flags</th><th>Supervisor</th><th>Results</th><th style={{ textAlign: "right" }}>Documents</th></tr></thead>
      <tbody>
        {assignments.map((a) => <TraineeRow key={a.id} a={a} cycle={cycle} open={expanded === a.id} busy={busy}
          onToggle={() => setExpanded(expanded === a.id ? null : a.id)} onReport={() => void openReport(a)} onFlags={() => setModal({ kind: "flags", a })}
          onRemind={() => void act(() => api<{ email: string; pending: number; copiedTo: string | null }>(`${cycleBase}/trainees/${a.id}/remind-supervisor`, { method: "POST" }), (o) => `Reminder sent to ${a.supervisorName} (${o.email}) for ${o.pending} report${o.pending === 1 ? "" : "s"} still to rate.${o.copiedTo ? ` Copy to ${o.copiedTo}.` : ""}`)}>
          <RowActions a={a} cycle={cycle} people={people} setNote={setNote} onChanged={() => { setLastAction(Date.now()); load(); }} />
        </TraineeRow>)}
      </tbody>
    </table>{assignments.length === 0 && <p className="muted" style={{ textAlign: "center", padding: "1.5rem" }}>No trainees in this cycle.</p>}</div>

    {modal?.kind === "report" && modal.a && <Modal wide title={`AI evaluation — ${modal.a.traineeName}`} onClose={() => setModal(null)}>
      <p style={{ textAlign: "right", margin: "0 0 .75rem" }}><a className="button tr-small" href={withBase(`/api/trainee-reports/assignments/${modal.a.id}/report.pdf`)}><Download size={14} aria-hidden="true" /> Download PDF</a></p>
      {reportHtml === null ? <p className="muted">Loading…</p> : <div className="tr-ai-report" dangerouslySetInnerHTML={{ __html: reportHtml }} />}
    </Modal>}

    {modal?.kind === "flags" && <Modal wide title={modal.a ? `Red flags — ${modal.a.traineeName}` : `Red flags — ${cycle.periodLabel}`} onClose={() => setModal(null)}>
      <p className="muted">Each report is compared word for word with the other reports in this cycle and with every earlier {TRACK_NAME[track]} report. Overlaps the AI judged to be template text are not shown. Copying flags appear on both trainees, since the comparison cannot tell who copied whom.</p>
      {(modal.a ? [modal.a] : flagged).map((a) => <div key={a.id}>
        <p style={{ margin: "1rem 0 .3rem", fontWeight: 700 }}>{a.traineeName} <span className="muted">({a.traineeCode}) · {a.traineeLocation}</span></p>
        <FlagList flags={a.flags} />
      </div>)}
    </Modal>}

    {modal?.kind === "results" && <ResultsModal ratedAwaiting={ratedAwaiting} unrated={awaitingResults - ratedAwaiting} onClose={() => setModal(null)}
      onSend={(includeUnrated) => { setModal(null); void act(() => api<{ queued: number }>(`${cycleBase}/send-results`, { method: "POST", body: { include_unrated: includeUnrated } }), (o) => `Sending results to ${o.queued} trainee(s)…`); }} />}

    {modal?.kind === "dates" && <DatesModal cycle={cycle} onClose={() => setModal(null)} onSave={(body) => { setModal(null); void act(() => api(cycleBase, { method: "PATCH", body }), "Dates updated."); }} />}
  </div>;
}

function TraineeRow({ a, cycle, open, busy, onToggle, onReport, onFlags, onRemind, children }: { a: Assignment; cycle: Cycle; open: boolean; busy: boolean; onToggle: () => void; onReport: () => void; onFlags: () => void; onRemind: () => void; children: ReactNode }) {
  return <>
    <tr className={open ? "is-open" : undefined}>
      <td><button type="button" className="tr-link-button" onClick={onToggle} aria-expanded={open} title="More actions">{open ? "▾" : "▸"}</button></td>
      <td><strong>{a.traineeName}</strong><span className="sub">{a.traineeCode}{a.traineeLocation ? ` · ${a.traineeLocation}` : ""}</span></td>
      <td>{a.supervisorName}<span className="sub">{a.hrSpocName ? `HR SPOC: ${a.hrSpocName}` : "HR SPOC: not set"}</span></td>
      <td><UploadStatus a={a} /></td>
      <td><AiStatus a={a} status={cycle.status} /></td>
      <td>{a.flags.length ? <button type="button" className={`tr-sev ${a.flags[0].severity}`} onClick={onFlags} style={{ padding: ".15rem .55rem" }}>⚑ {a.flags.length}</button> : a.evalStatus === "done" ? <span className="muted">none</span> : <span className="muted">—</span>}</td>
      <td>{a.supervisorRating
        ? <span title={a.supervisorComments ?? ""}><strong>{a.supervisorRating}/5</strong> <span className="muted">{RATING_LABEL[a.supervisorRating]}</span></span>
        : a.evalStatus === "done"
          ? <div><span className="muted">awaiting</span>{cycle.status === "reviewing" && <>{" "}<button type="button" className="secondary tr-small" disabled={busy} onClick={onRemind} title={`E-mail ${a.supervisorName} a reminder`}><Bell size={12} aria-hidden="true" /> Remind</button>{a.supervisorRemindedAt && <span className="sub">reminded {fmtDateTime(a.supervisorRemindedAt)}</span>}</>}</div>
          : <span className="muted">—</span>}</td>
      <td>{a.resultsSentAt ? <span className="success">sent {fmtDate(a.resultsSentAt)}</span> : a.resultsError ? <span className="tr-red" title={a.resultsError}>failed</span> : <span className="muted">—</span>}</td>
      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
        {a.submittedAt && <a href={withBase(`/api/trainee-reports/assignments/${a.id}/file`)} title={`Download ${a.fileName}`} aria-label={`Download ${a.fileName}`}><FileText size={18} aria-hidden="true" /></a>}{" "}
        {a.evalStatus === "done" && <button type="button" className="tr-small" onClick={onReport}>AI report</button>}
      </td>
    </tr>
    {open && <tr><td colSpan={9} style={{ padding: 0 }}>{children}</td></tr>}
  </>;
}

function ResultsModal({ ratedAwaiting, unrated, onClose, onSend }: { ratedAwaiting: number; unrated: number; onClose: () => void; onSend: (includeUnrated: boolean) => void }) {
  const [includeUnrated, setIncludeUnrated] = useState(ratedAwaiting === 0);
  const n = ratedAwaiting + (includeUnrated ? unrated : 0);
  return <Modal title="Send results to trainees" onClose={onClose}>
    <p>Each trainee receives an e-mail with their AI evaluation report (PDF) and their supervisor&apos;s rating and comments. Red flags are not included. Nobody is e-mailed twice.</p>
    <ul>
      <li><strong>{ratedAwaiting}</strong> rated by their supervisor, ready to send.</li>
      {unrated > 0 && <li><strong>{unrated}</strong> evaluated but not yet rated by their supervisor.</li>}
    </ul>
    {unrated > 0 && <label style={{ display: "flex", gap: ".5rem", alignItems: "center", fontWeight: 500 }}>
      <input type="checkbox" style={{ width: "auto" }} checked={includeUnrated} onChange={(e) => setIncludeUnrated(e.target.checked)} />
      Also send to the {unrated} not yet rated (their e-mail will say &quot;Supervisor&apos;s rating: not given&quot;)
    </label>}
    <div className="tr-toolbar" style={{ justifyContent: "flex-end" }}>
      <button type="button" className="secondary" onClick={onClose}>Cancel</button>
      <button type="button" disabled={!n} onClick={() => onSend(includeUnrated)}><Mail size={14} aria-hidden="true" /> Send to {n} trainee{n === 1 ? "" : "s"}</button>
    </div>
  </Modal>;
}

function DatesModal({ cycle, onClose, onSave }: { cycle: Cycle; onClose: () => void; onSave: (body: Record<string, string>) => void }) {
  const [period, setPeriod] = useState(cycle.periodLabel);
  const [submitBy, setSubmitBy] = useState(istYmd(cycle.submitBy));
  const [reviewBy, setReviewBy] = useState(istYmd(cycle.reviewBy));
  const save = () => {
    const body: Record<string, string> = {};
    if (period !== cycle.periodLabel) body.period_label = period;
    if (cycle.status === "collecting" && submitBy !== istYmd(cycle.submitBy)) body.submit_by = submitBy;
    if (reviewBy !== istYmd(cycle.reviewBy)) body.review_by = reviewBy;
    onSave(body);
  };
  return <Modal title="Change month and dates" onClose={onClose}>
    <div style={{ display: "grid", gap: "1rem" }}>
      <label>Report month<input value={period} onChange={(e) => setPeriod(e.target.value)} /></label>
      <label>Last date for trainees<input type="date" value={submitBy} disabled={cycle.status !== "collecting"} onChange={(e) => setSubmitBy(e.target.value)} />
        {cycle.status !== "collecting" && <span className="muted" style={{ fontWeight: 400 }}>Reports are already evaluated: reopen individual trainees instead.</span>}</label>
      <label>Last date for supervisors<input type="date" value={reviewBy} onChange={(e) => setReviewBy(e.target.value)} /></label>
      <p className="muted">Moving a date later sends a fresh reminder 2 days before the new date.</p>
    </div>
    <div className="tr-toolbar" style={{ justifyContent: "flex-end" }}>
      <button type="button" className="secondary" onClick={onClose}>Cancel</button>
      <button type="button" onClick={save}>Save</button>
    </div>
  </Modal>;
}
