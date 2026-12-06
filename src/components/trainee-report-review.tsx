"use client";

import { Download, FileText, Flag } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, fmtDate, fmtDateTime } from "@/components/trainee-report-client";
import { withBase } from "@/lib/base-path";
import { RATING_LABEL, flagLine, type ReportFlag } from "@/lib/trainee-report-rules";

type Trainee = {
  id: string; traineeName: string; traineeCode: string; traineeLocation: string | null; traineeDesignation: string | null;
  submittedAt: string | null; evaluated: boolean; aiPercent: number | null; aiPoints: number | null; flags: ReportFlag[]; reportHtml: string | null;
  supervisorRating: number | null; supervisorComments: string | null; reviewedAt: string | null;
};
type Info = { supervisorName: string; track: string; periodLabel: string; reviewBy: string; canReview: boolean; evaluated: boolean; trainees: Trainee[] };

function TraineeCard({ t, token, canReview, onSaved }: { t: Trainee; token: string; canReview: boolean; onSaved: () => void }) {
  const [rating, setRating] = useState(t.supervisorRating ?? 0);
  const [comments, setComments] = useState(t.supervisorComments ?? "");
  const [showReport, setShowReport] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const dirty = rating !== (t.supervisorRating ?? 0) || comments !== (t.supervisorComments ?? "");

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      await api(`/api/review/${token}/${t.id}`, { method: "POST", body: { rating, comments } });
      setMessage({ ok: true, text: "Saved." });
      onSaved();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : "It could not be saved. Please try again." });
    } finally {
      setSaving(false);
    }
  };

  return <div className="card">
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: ".75rem" }}>
      <div>
        <h2 style={{ margin: 0 }}>{t.traineeName}</h2>
        <p className="muted" style={{ margin: ".2rem 0 0" }}>{[t.traineeCode, t.traineeDesignation, t.traineeLocation].filter(Boolean).join(" · ")}</p>
      </div>
      {t.evaluated && <div className="tr-score"><strong>{t.aiPercent}%</strong><span className="muted">AI score · {t.aiPoints}/30</span></div>}
    </div>

    {!t.submittedAt ? <p className="muted">No report was uploaded.</p> : !t.evaluated ? <p className="muted">Uploaded {fmtDateTime(t.submittedAt)} — the AI evaluation is not ready yet.</p> : <>
      {t.flags.length > 0 && <div className="tr-flags-box">
        <p className="tr-red" style={{ margin: 0, display: "flex", gap: ".4rem", alignItems: "center" }}><Flag size={16} aria-hidden="true" /> Red flags</p>
        <ul style={{ margin: ".5rem 0 0", paddingLeft: "1.1rem" }}>
          {t.flags.map((f, i) => <li key={i}><strong style={{ textTransform: "uppercase" }}>{f.severity}</strong> · {f.kind === "repeat" ? "Repeats an earlier report" : "Copying"}: {flagLine(f)}{f.explanation && <span className="muted" style={{ display: "block" }}>{f.explanation}</span>}</li>)}
        </ul>
      </div>}

      <div className="tr-toolbar">
        <a className="button secondary tr-small" href={withBase(`/api/review/${token}/${t.id}/file`)}><FileText size={14} aria-hidden="true" /> Trainee&apos;s report</a>
        <a className="button secondary tr-small" href={withBase(`/api/review/${token}/${t.id}/report.pdf`)}><Download size={14} aria-hidden="true" /> AI assessment (PDF)</a>
        <button type="button" className="tr-link-button" onClick={() => setShowReport(!showReport)}>{showReport ? "Hide" : "View"} AI assessment here</button>
      </div>
      {showReport && t.reportHtml && <div className="tr-ai-report" dangerouslySetInnerHTML={{ __html: t.reportHtml }} />}

      <div style={{ borderTop: "1px solid #e3e8f0", marginTop: "1rem", paddingTop: "1rem", display: "grid", gap: ".8rem" }}>
        <strong>Your rating</strong>
        <div className="tr-rate">
          {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" disabled={!canReview} onClick={() => setRating(n)} aria-pressed={rating === n} aria-label={`Rate ${n} of 5, ${RATING_LABEL[n]}`}><strong>{n}</strong> <small>{RATING_LABEL[n]}</small></button>)}
        </div>
        <label>Your comments
          <textarea value={comments} onChange={(e) => setComments(e.target.value)} disabled={!canReview} rows={4} placeholder="What did the trainee do well this month, and what should they work on?" />
        </label>
        <div style={{ display: "flex", flexWrap: "wrap", gap: ".75rem", alignItems: "center" }}>
          {canReview && <button type="button" disabled={saving || !rating || !comments.trim() || !dirty} onClick={() => void save()}>{saving ? "Saving…" : t.supervisorRating ? "Update" : "Submit rating"}</button>}
          {t.reviewedAt && !dirty && <span className="success">Rated {fmtDateTime(t.reviewedAt)}</span>}
          {message && <span className={message.ok ? "success" : "tr-red"} role={message.ok ? "status" : "alert"}>{message.text}</span>}
        </div>
      </div>
    </>}
  </div>;
}

/** One link per supervisor per cycle, listing every trainee they supervise. */
export function TraineeReportReview({ token }: { token: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let off = false;
    api<Info>(`/api/review/${token}`).then((d) => { if (!off) { setInfo(d); setError(null); } }).catch((err) => { if (!off) setError(err instanceof Error ? err.message : "This link could not be opened."); });
    return () => { off = true; };
  }, [token, tick]);

  const pending = info?.trainees.filter((t) => t.evaluated && !t.supervisorRating).length ?? 0;
  if (error) return <p className="tr-bad" role="alert">{error}</p>;
  if (!info) return <p className="muted" style={{ textAlign: "center" }}>Loading…</p>;
  return <>
    <div className="card">
      <p className="tr-kicker">{info.track} trainee reports · {info.periodLabel}</p>
      <h1 style={{ margin: ".2rem 0 0" }}>Hello {info.supervisorName}</h1>
      {!info.evaluated ? <p className="muted">The reports are still being evaluated. You will receive an e-mail when they are ready.</p>
        : info.canReview ? <p className="muted">Please review each trainee&apos;s report and the AI assessment, then give your comments and a final rating by <strong>{fmtDate(info.reviewBy)}</strong>.{pending > 0 ? ` ${pending} still to rate.` : " All done — thank you."}</p>
          : <p className="tr-red">The last date for ratings ({fmtDate(info.reviewBy)}) has passed. Please contact HR if you still need to rate.</p>}
    </div>
    {info.evaluated && info.trainees.map((t) => <TraineeCard key={t.id} t={t} token={token} canReview={info.canReview} onSaved={load} />)}
  </>;
}
