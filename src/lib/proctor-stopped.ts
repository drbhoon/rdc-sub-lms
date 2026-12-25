import { env } from "@/lib/env";

/** What the person is told (Dr Bhoon's words, 2026-12-25). The proctor service says the same on the phone. */
export const STOPPED_MESSAGE = "You are violating Rules. Please contact HR to retake.";

/**
 * Which of these attempts the proctor service has stopped, with the reason for each. Apart from lib/proctor.ts
 * because the worker asks it too. Never throws: a service that cannot be reached must not hold anyone's answers
 * back, so its silence means "none".
 */
export async function stoppedReasons(attemptIds: string[]): Promise<Map<string, string>> {
  if (!attemptIds.length || !env.PROCTOR_URL || !env.PROCTOR_API_KEY || env.PROCTOR_API_KEY.length < 24) return new Map();
  try {
    const response = await fetch(`${env.PROCTOR_URL.replace(/\/$/, "")}/api/app/sessions/stopped`, {
      method: "POST",
      headers: { "X-Proctor-Key": env.PROCTOR_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ test_ids: attemptIds.slice(0, 200) }),
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error(`answered ${response.status}`);
    return new Map(Object.entries((await response.json() as { stopped: Record<string, string> }).stopped));
  } catch (error) {
    console.error("[proctor] could not ask which tests were stopped:", error instanceof Error ? error.message : error);
    return new Map();
  }
}
