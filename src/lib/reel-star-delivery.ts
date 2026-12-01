/**
 * Delivering a reel's Prerna Stars to the Rewards app.
 *
 * A grant is written as a row the moment it is earned (approval, or a 100-like milestone) and sent from here,
 * straight away and again by the worker until Rewards accepts it. Rewards grants a reference once, so sending
 * the same one twice is harmless, which is what lets this simply retry. It is the Rewards app that e-mails the person.
 *
 * Relative imports only for the pure parts, so the rules can be tested; the database part sits below them.
 */

/** Minutes to wait before the nth try again: 1, 2, 4 ... up to an hour. */
export function retryDelayMinutes(attempts: number): number {
  return Math.min(60, 2 ** Math.max(0, attempts));
}

/** After this many tries a grant is marked FAILED for an administrator to look at (about two days at an hour apart). */
export const MAX_GRANT_ATTEMPTS = 50;

export type RewardsAnswer = { delivered: true } | { delivered: false; error: string };

/** What Rewards' answer means: granted and already-granted are both done; anything else is tried again. */
export function readRewardsAnswer(status: number, body: unknown): RewardsAnswer {
  const result = body && typeof body === "object" ? String((body as { status?: unknown }).status ?? "") : "";
  if (status === 200 && (result === "granted" || result === "already-granted")) return { delivered: true };
  if (status === 200 && result === "unknown-employee") return { delivered: false, error: "Rewards does not know this employee yet (its list refreshes every few hours)." };
  return { delivered: false, error: `Rewards answered ${status}${result ? ` (${result})` : ""}.` };
}

export type GrantToSend = {
  ref: string;
  email: string;
  employeeCode: string;
  stars: number;
  title: string;
  reason: "approved" | "likes";
  likes?: number;
};

export function rewardsBase(): string {
  return (process.env.REWARDS_URL?.trim() || "http://rewards:3000/rewards").replace(/\/$/, "");
}

/** Post one grant to Rewards. Never throws: a network failure is an answer that says "try again". */
export async function postGrant(grant: GrantToSend, send: typeof fetch = fetch): Promise<RewardsAnswer> {
  const key = process.env.MASTER_API_KEY ?? "";
  if (!key) return { delivered: false, error: "MASTER_API_KEY is not set, so Rewards cannot be reached." };
  try {
    const response = await send(`${rewardsBase()}/api/integrations/grant-stars`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-master-key": key },
      body: JSON.stringify(grant),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await response.json().catch(() => null);
    return readRewardsAnswer(response.status, body);
  } catch (error) {
    return { delivered: false, error: error instanceof Error ? error.message : "Rewards could not be reached." };
  }
}
