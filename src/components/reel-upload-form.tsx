"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { withBase } from "@/lib/base-path";
import { MAX_REEL_BYTES, MAX_REEL_SECONDS } from "@/lib/reels";
import { sendForm, videoSeconds } from "@/lib/send-video";

/** Upload a short MP4 as a reel. Checks size and length here, so a long video is turned away before it travels. */
export function ReelUploadForm({ courseId }: { courseId: string }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");
  const [ok, setOk] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [percent, setPercent] = useState<number | null>(null);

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
    if (file.size > MAX_REEL_BYTES) { refuse(`A reel must be under ${MAX_REEL_BYTES / 1048576} MB. For a longer video, add it as a lesson.`); return; }
    setBusy(true);
    setMessage("Checking the video…");
    const length = await videoSeconds(file);
    const seconds = length === null ? null : Math.round(length);
    if (seconds !== null && seconds > MAX_REEL_SECONDS) {
      refuse(`This video is ${Math.round(seconds / 60 * 10) / 10} minutes. A reel is at most ${MAX_REEL_SECONDS / 60} minutes; for a longer video, add it as a lesson.`);
      return;
    }
    if (seconds !== null) data.set("durationSeconds", String(seconds));
    setMessage("Uploading… keep this page open.");
    setPercent(0);
    const result = await sendForm(withBase(`/api/courses/${courseId}/reels`), data, setPercent);
    setPercent(null);
    if (!result.ok) { refuse(result.message); return; }
    setBusy(false);
    setOk(true);
    setMessage(result.message || "Added.");
    form.current?.reset();
    router.refresh();
  }

  return <form ref={form} onSubmit={submit} className="form">
    <label>Video (MP4, up to {MAX_REEL_BYTES / 1048576} MB and {MAX_REEL_SECONDS / 60} minutes)<input name="file" type="file" accept="video/mp4,.mp4" required /></label>
    <label>Title<input name="title" required minLength={3} maxLength={150} placeholder="Check the slump before you pour" /></label>
    <label>Caption (optional)<textarea name="caption" maxLength={500} rows={2} /></label>
    {message && (failed
      ? <p className="message error-box" role="alert"><strong className="error">Not uploaded.</strong> {message}</p>
      : <p className={ok ? "message success" : "message"} role="status">{message}</p>)}
    {percent !== null && <progress className="upload-progress" max={100} value={percent} aria-label="Upload progress" />}
    <button disabled={busy}>{percent !== null ? (percent < 100 ? `Uploading ${percent}%` : "Saving…") : busy ? "Working..." : "Add reel"}</button>
  </form>;
}
