"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { withBase } from "@/lib/base-path";

/** Opens (or picks up again) the sitting. A plain fetch to a fixed address, so a page open across a release still works. */
export function KaushalStartButton({ courseId, label }: { courseId: string; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function start() {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(withBase("/api/kaushal/start"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ courseId }) });
      const body = await response.json().catch(() => null) as { attemptId?: string; message?: string } | null;
      if (response.ok && body?.attemptId) { router.push(`/learn/courses/${courseId}/kaushal/${body.attemptId}`); return; }
      setMessage(body?.message ?? `Could not start (error ${response.status}). Please try again.`);
    } catch {
      setMessage("No connection to the server. Please check the network and try again.");
    }
    setBusy(false);
  }

  return <>
    {message && <p className="message error-box" role="alert">{message}</p>}
    <div className="button-row"><button type="button" disabled={busy} onClick={() => void start()}>{busy ? "Starting..." : label}</button></div>
  </>;
}
