/** The browser's side of a test in progress: a copy of the answers on this device, and calls that always settle. */
import { withBase } from "@/lib/base-path";
import { readDraft, type Draft } from "@/lib/assessment-draft";

const storageKey = (attemptId: string) => `rdc-attempt-${attemptId}`;

export function readDeviceCopy(attemptId: string): { answers: Draft; at: number } {
  try {
    const stored = JSON.parse(window.localStorage.getItem(storageKey(attemptId)) ?? "null") as { answers?: unknown; at?: unknown } | null;
    return { answers: readDraft(stored?.answers), at: Number(stored?.at) || 0 };
  } catch {
    return { answers: {}, at: 0 };
  }
}

export function writeDeviceCopy(attemptId: string, answers: Draft) {
  try { window.localStorage.setItem(storageKey(attemptId), JSON.stringify({ answers, at: Date.now() })); } catch { /* private window or full: the server copy still works */ }
}

export function clearDeviceCopy(attemptId: string) {
  try { window.localStorage.removeItem(storageKey(attemptId)); } catch { /* nothing to clear */ }
}

export type AttemptReply = { ok: boolean; status: number; message: string; scorePercent?: number; passed?: boolean; submitted?: boolean };

/** Send the answers: PUT saves them, POST submits. Never throws, so a bad network cannot take the page down. */
export async function sendAnswers(attemptId: string, method: "PUT" | "POST", answers: Draft): Promise<AttemptReply> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(withBase(`/api/assessments/attempts/${attemptId}`), {
      method, headers: { "content-type": "application/json" }, body: JSON.stringify({ answers }), signal: controller.signal,
    });
    // A proxy or a restarting server answers with a page, not our JSON.
    const body = await response.json().catch(() => null) as Partial<AttemptReply> | null;
    const message = body?.message ?? (response.ok ? "" : `The server did not accept it (error ${response.status}). Your answers are safe; please try again in a minute.`);
    return { ...body, ok: response.ok && body !== null, status: response.status, message: message || (response.ok && body !== null ? "" : "The server's reply could not be read. Your answers are safe; please try again.") };
  } catch {
    return { ok: false, status: 0, message: "No connection to the server. Your answers are safe on this device; check the network and try again." };
  } finally {
    clearTimeout(timer);
  }
}
