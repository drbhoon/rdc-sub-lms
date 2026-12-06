/** The browser's side of the trainee-report screens: JSON calls that always say what went wrong, and file uploads. */
import { withBase } from "@/lib/base-path";

export async function api<T = Record<string, unknown>>(path: string, init: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(withBase(path), {
      method: init.method ?? "GET",
      headers: init.body !== undefined ? { "content-type": "application/json" } : undefined,
      body: init.form ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
    });
  } catch {
    throw new Error("No connection to the server. Please check the network and try again.");
  }
  const data = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(data.error || `The server did not accept it (error ${response.status}).`);
  return data as T;
}

export const fileForm = (file: File) => { const form = new FormData(); form.set("file", file); return form; };

const IST = "Asia/Kolkata";
export const fmtDate = (value: string | Date | null | undefined) => (value ? new Date(value).toLocaleDateString("en-IN", { timeZone: IST, day: "2-digit", month: "short", year: "numeric" }) : "");
export const fmtDateTime = (value: string | Date | null | undefined) => (value ? new Date(value).toLocaleString("en-IN", { timeZone: IST, day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" }) : "");
