"use client";

import { useState } from "react";
import { checkSavedPhotos, type PhotoCheckResult } from "@/actions/photo";

/** Goes through every saved LMS photo, a few at a time so that no request takes long, and lists who was asked for a new one. */
export function PhotoCheckButton() {
  const [running, setRunning] = useState(false);
  const [checked, setChecked] = useState(0);
  const [asked, setAsked] = useState<PhotoCheckResult["asked"]>([]);
  const [message, setMessage] = useState("");

  async function run() {
    if (!window.confirm("Check every saved LMS photo? Anyone whose photo does not show one clear face is asked for a new one the next time they open LMS, before they can use it.")) return;
    setRunning(true); setChecked(0); setAsked([]); setMessage("");
    let after: string | null = null;
    let done = 0;
    try {
      do {
        const result: PhotoCheckResult = await checkSavedPhotos(after);
        if (result.error) { setMessage(result.error); return; }
        done += result.checked;
        setChecked(done);
        setAsked((list) => [...list, ...result.asked]);
        after = result.next;
      } while (after);
      setMessage(`Finished: ${done} photo${done === 1 ? "" : "s"} checked.`);
    } catch {
      setMessage("The check stopped. The photos done so far are kept; press the button to start again.");
    } finally {
      setRunning(false);
    }
  }

  return <div>
    <button type="button" className="secondary" disabled={running} onClick={() => void run()}>{running ? `Checking… ${checked} done` : "Check all saved photos"}</button>
    {message && <p role="status">{message}</p>}
    {asked.length > 0 && <>
      <p><strong>{asked.length} {asked.length === 1 ? "person is" : "people are"} asked for a new photo:</strong></p>
      <ul>{asked.map((person) => <li key={person.code}>{person.name} <span className="muted">{person.code}</span>: {person.why}</li>)}</ul>
    </>}
    {!running && message.startsWith("Finished") && asked.length === 0 && <p>Every photo shows one clear face.</p>}
  </div>;
}
