"use client";

import { CheckCircle2, Clock, FileUp } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, fileForm, fmtDate, fmtDateTime } from "@/components/trainee-report-client";
import { ACCEPT_ATTRIBUTE, MAX_FILE_MB } from "@/lib/trainee-report-rules";

type Info = {
  traineeName: string; traineeCode: string; track: string; periodLabel: string; deadline: string; canUpload: boolean;
  submitted: { fileName: string | null; submittedAt: string; fileSize: number | null } | null;
};

/** A trainee's own link: upload (or replace) this month's report until the last date. */
export function TraineeReportUpload({ token }: { token: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [justSent, setJustSent] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let off = false;
    api<Info>(`/api/report/${token}`).then((d) => { if (!off) { setInfo(d); setError(null); } }).catch((err) => { if (!off) setError(err instanceof Error ? err.message : "This link could not be opened."); });
    return () => { off = true; };
  }, [token, tick]);

  const choose = (f: File | undefined) => {
    setUploadError(null);
    setJustSent(false);
    if (f && f.size > MAX_FILE_MB * 1024 * 1024) { setFile(null); return setUploadError(`This file is larger than ${MAX_FILE_MB} MB. Please reduce it (or take a smaller photo) and try again.`); }
    setFile(f ?? null);
  };

  const upload = async () => {
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      await api(`/api/report/${token}/upload`, { method: "POST", form: fileForm(file) });
      setFile(null);
      setJustSent(true);
      load();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : "The upload did not work. Please try again.");
    } finally {
      setUploading(false);
    }
  };

  return <div className="card">
    {error ? <p className="tr-bad" role="alert">{error}</p> : !info ? <p className="muted">Loading…</p> : <>
      <p className="tr-kicker">{info.track} monthly report</p>
      <h1 style={{ margin: ".2rem 0 0" }}>{info.periodLabel}</h1>
      <p>Hello <strong>{info.traineeName}</strong> ({info.traineeCode}).</p>
      <p className={info.canUpload ? "muted" : "tr-red"} style={{ display: "flex", gap: ".4rem", alignItems: "center" }}>
        <Clock size={16} aria-hidden="true" />{info.canUpload ? <span>Last date: <strong>{fmtDate(info.deadline)}</strong></span> : <span>The last date ({fmtDate(info.deadline)}) has passed.</span>}
      </p>
      {info.submitted && <div className="tr-ok" style={{ display: "flex", gap: ".6rem" }}>
        <CheckCircle2 size={20} aria-hidden="true" style={{ flex: "0 0 auto" }} />
        <div>
          <strong>{justSent ? "Thank you — your report has been received." : "Your report has been received."}</strong>
          <div style={{ wordBreak: "break-all" }}>{info.submitted.fileName} · {fmtDateTime(info.submitted.submittedAt)}</div>
          {info.canUpload && <div>You can replace it with a new file until the last date.</div>}
        </div>
      </div>}
      {info.canUpload ? <div style={{ marginTop: "1.2rem", display: "grid", gap: ".8rem" }}>
        <button type="button" className="tr-drop" onClick={() => input.current?.click()}>
          <FileUp size={30} aria-hidden="true" />
          <span>{file ? file.name : info.submitted ? "Choose a new file" : "Choose your report"}</span>
          <span style={{ fontSize: ".8rem", fontWeight: 400 }}>PDF, Word (.docx) or a photo · up to {MAX_FILE_MB} MB</span>
        </button>
        <input ref={input} type="file" accept={ACCEPT_ATTRIBUTE} hidden onChange={(e) => choose(e.target.files?.[0])} />
        {uploadError && <p className="tr-red" role="alert" style={{ margin: 0 }}>{uploadError}</p>}
        <button type="button" disabled={!file || uploading} onClick={() => void upload()}>{uploading ? "Uploading…" : info.submitted ? "Replace my report" : "Upload my report"}</button>
      </div> : !info.submitted && <p className="tr-bad">No report was received. Please contact HR if you still need to submit it.</p>}
    </>}
  </div>;
}
