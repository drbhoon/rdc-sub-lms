/** The browser's side of a Kaushal test in progress: a copy of the answers on this device, and calls that always settle. */
import { withBase } from "@/lib/base-path";

export type KaushalReply = {
  ok: boolean;
  status: number;
  message: string;
  submitted?: boolean;
  percent?: number;
  score?: number;
  total?: number;
  qualified?: boolean;
  startedAt?: string;
  remainingSeconds?: number;
  questions?: string[];
};

/** Never throws, so a bad network cannot take the page down. */
export async function sendKaushal(attemptId: string, method: "PUT" | "POST", payload: object): Promise<KaushalReply> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(withBase(`/api/kaushal/${attemptId}`), {
      method, headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal: controller.signal,
    });
    // A proxy or a restarting server answers with a page, not our JSON.
    const body = await response.json().catch(() => null) as Partial<KaushalReply> | null;
    const message = body?.message ?? (response.ok ? "" : `The server did not accept it (error ${response.status}). Your answers are safe; please try again in a minute.`);
    return { ...body, ok: response.ok && body !== null, status: response.status, message: message || (response.ok && body !== null ? "" : "The server's reply could not be read. Your answers are safe; please try again.") };
  } catch {
    return { ok: false, status: 0, message: "No connection to the server. Your answers are safe on this device; check the network and try again." };
  } finally {
    clearTimeout(timer);
  }
}

const copyKey = (attemptId: string, part: "A" | "B") => `rdc-kaushal-${part}-${attemptId}`;

export function readCopy(attemptId: string, part: "A" | "B"): { answers: Record<string, string>; at: number } {
  try {
    const stored = JSON.parse(window.localStorage.getItem(copyKey(attemptId, part)) ?? "null") as { answers?: unknown; at?: unknown } | null;
    const answers: Record<string, string> = {};
    if (stored?.answers && typeof stored.answers === "object") {
      for (const [key, value] of Object.entries(stored.answers)) if (typeof value === "string") answers[key] = value;
    }
    return { answers, at: Number(stored?.at) || 0 };
  } catch {
    return { answers: {}, at: 0 };
  }
}

export function writeCopy(attemptId: string, part: "A" | "B", answers: Record<string, string>) {
  try { window.localStorage.setItem(copyKey(attemptId, part), JSON.stringify({ answers, at: Date.now() })); } catch { /* private window or full: the server copy still works */ }
}

export function clearCopy(attemptId: string, part: "A" | "B") {
  try { window.localStorage.removeItem(copyKey(attemptId, part)); } catch { /* nothing to clear */ }
}

/** The server's copy and this device's copy of the same answers, put together; where both have a question, the later copy wins. */
export function mergeCopies(server: { answers: Record<string, string>; at: number }, device: { answers: Record<string, string>; at: number }) {
  return device.at > server.at ? { ...server.answers, ...device.answers } : { ...device.answers, ...server.answers };
}

export const sameAnswers = (left: Record<string, string>, right: Record<string, string>) => {
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
};
