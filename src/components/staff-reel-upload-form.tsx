"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { withBase } from "@/lib/base-path";
import { sendForm, videoSeconds } from "@/lib/send-video";
import { staffReelLengthOk, STAFF_REEL_MAX_BYTES, STAFF_REEL_MAX_SECONDS } from "@/lib/staff-reels";

/** Send a reel for approval. A video that is too long or too big is turned away here, before it travels; the server checks again. */
export function StaffReelUploadForm({ remaining }: { remaining: number }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");
  const [ok, setOk] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [percent, setPercent] = useState<number | null>(null);

  if (remaining <= 0) return <p className="message">You have sent all your reels for this month. You can send more next month.</p>;

  function refuse(text: string) {
    setBusy(false);
    setFailed(true);
    setMessage(text);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get("file");
    setOk(false);
    setFailed(false);
    if (!(file instanceof File) || !file.size) { refuse("Choose a video file."); return; }
    if (file.size > STAFF_REEL_MAX_BYTES) { refuse(`A reel must be under ${STAFF_REEL_MAX_BYTES / 1048576} MB.`); return; }
    setBusy(true);
    setMessage("Checking the video…");
    const seconds = await videoSeconds(file);
    if (seconds !== null && !staffReelLengthOk(seconds)) {
      refuse(`This video is ${Math.round(seconds)} seconds long. A reel can be at most ${STAFF_REEL_MAX_SECONDS} seconds.`);
      return;
    }
    setMessage("Uploading… keep this page open.");
    setPercent(0);
    const result = await sendForm(withBase("/api/staff-reels"), data, setPercent);
    setPercent(null);
    if (!result.ok) { refuse(result.message); return; }
    setBusy(false);
    setOk(true);
    setMessage(result.message || "Sent for approval.");
    form.current?.reset();
    router.refresh();
  }

  return <form ref={form} onSubmit={submit} className="form">
    <label>Video (MP4, up to {STAFF_REEL_MAX_SECONDS} seconds and {STAFF_REEL_MAX_BYTES / 1048576} MB)<input name="file" type="file" accept="video/mp4,.mp4" required /></label>
    <label>Title<input name="title" required minLength={3} maxLength={120} placeholder="Wearing the right PPE at the batching plant" /></label>
    <label>A line about it (optional)<textarea name="caption" maxLength={300} rows={2} /></label>
    <p className="muted">You can send {remaining} more {remaining === 1 ? "reel" : "reels"} this month.</p>
    {message && (failed
      ? <p className="message error-box" role="alert"><strong className="error">Not uploaded.</strong> {message}</p>
      : <p className={ok ? "message success" : "message"} role="status">{message}</p>)}
    {percent !== null && <progress className="upload-progress" max={100} value={percent} aria-label="Upload progress" />}
    <button disabled={busy}>{percent !== null ? (percent < 100 ? `Uploading ${percent}%` : "Saving…") : busy ? "Working..." : "Send for approval"}</button>
  </form>;
}
