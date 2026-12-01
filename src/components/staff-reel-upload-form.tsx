"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { withBase } from "@/lib/base-path";
import { staffReelLengthOk, STAFF_REEL_MAX_BYTES, STAFF_REEL_MAX_SECONDS } from "@/lib/staff-reels";

/** How long a video is, read in the browser before anything is sent. Null if the browser cannot tell. */
function videoLength(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const probe = document.createElement("video");
    probe.preload = "metadata";
    const done = (seconds: number | null) => { URL.revokeObjectURL(url); resolve(seconds); };
    probe.onloadedmetadata = () => done(Number.isFinite(probe.duration) ? probe.duration : null);
    probe.onerror = () => done(null);
    probe.src = url;
  });
}

/** Send a reel for approval. A video that is too long or too big is turned away here, before it travels; the server checks again. */
export function StaffReelUploadForm({ remaining }: { remaining: number }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);

  if (remaining <= 0) return <p className="message">You have sent all your reels for this month. You can send more next month.</p>;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get("file");
    setOk(false);
    if (!(file instanceof File) || !file.size) { setMessage("Choose a video file."); return; }
    if (file.size > STAFF_REEL_MAX_BYTES) { setMessage(`A reel must be under ${STAFF_REEL_MAX_BYTES / 1048576} MB.`); return; }
    setBusy(true);
    setMessage("Checking the video…");
    const seconds = await videoLength(file);
    if (seconds !== null && !staffReelLengthOk(seconds)) {
      setBusy(false);
      setMessage(`This video is ${Math.round(seconds)} seconds long. A reel can be at most ${STAFF_REEL_MAX_SECONDS} seconds.`);
      return;
    }
    setMessage("Uploading…");
    try {
      const response = await fetch(withBase("/api/staff-reels"), { method: "POST", body: data });
      const body = await response.json().catch(() => ({})) as { message?: string };
      setOk(response.ok);
      setMessage(body.message ?? (response.ok ? "Sent for approval." : "The upload failed."));
      if (response.ok) { form.current?.reset(); router.refresh(); }
    } catch {
      setMessage("The upload did not go through. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return <form ref={form} onSubmit={submit} className="form">
    <label>Video (MP4, up to {STAFF_REEL_MAX_SECONDS} seconds and {STAFF_REEL_MAX_BYTES / 1048576} MB)<input name="file" type="file" accept="video/mp4,.mp4" required /></label>
    <label>Title<input name="title" required minLength={3} maxLength={120} placeholder="Wearing the right PPE at the batching plant" /></label>
    <label>A line about it (optional)<textarea name="caption" maxLength={300} rows={2} /></label>
    <p className="muted">You can send {remaining} more {remaining === 1 ? "reel" : "reels"} this month.</p>
    {message && <p className={ok ? "message success" : "message"} role="status">{message}</p>}
    <button disabled={busy}>{busy ? "Working..." : "Send for approval"}</button>
  </form>;
}
