import "server-only";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { fetchMasterByCodes, masterConfigured } from "@/lib/master";

/**
 * LMS's side of the proctor service (rdc-proctor, hr.rdcc.ai/proctor).
 *
 * The service keeps everything about faces: the test photos, which tests are proctored, every session and its
 * timeline. LMS keeps none of it in its own database. It talks to the service over the private Docker network
 * with its own key; the phone talks to it directly, with a token that is good for one attempt only.
 */

export const PROCTOR_APP_NAME = "lms";

/** Both set, and the key long enough to be a real one (the service ignores keys under 24 characters). */
export function proctorConfigured() {
  return Boolean(env.PROCTOR_URL && env.PROCTOR_API_KEY && env.PROCTOR_API_KEY.length >= 24);
}

export class ProctorError extends Error {
  constructor(message: string, readonly status: number, readonly body: unknown = null) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  if (!proctorConfigured()) throw new ProctorError("Proctoring is not set up on this server.", 503);
  const { json, ...rest } = init;
  const response = await fetch(`${env.PROCTOR_URL!.replace(/\/$/, "")}${path}`, {
    ...rest,
    method: rest.method ?? (json === undefined ? "GET" : "POST"),
    headers: { "X-Proctor-Key": env.PROCTOR_API_KEY!, ...(json === undefined ? {} : { "Content-Type": "application/json" }), ...rest.headers },
    body: json === undefined ? rest.body : JSON.stringify(json),
    cache: "no-store",
    signal: rest.signal ?? AbortSignal.timeout(20_000),
  });
  const body = await response.json().catch(() => null) as T | null;
  if (!response.ok) throw new ProctorError((body as { error?: string } | null)?.error ?? `Proctor service answered ${response.status}`, response.status, body);
  return body as T;
}

// ── tests ──

/** What the service last said, for the minutes it cannot be reached. */
let lastKnown: Set<string> | null = null;

/**
 * The assessment ids that are proctored. When the service cannot be reached, the last list it gave is used, and
 * none if there never was one: tests are never blocked by it.
 */
export async function proctoredAssessmentIds(): Promise<Set<string>> {
  if (!proctorConfigured()) return new Set();
  try {
    lastKnown = new Set((await call<{ proctored: string[] }>("/api/app/tests", { signal: AbortSignal.timeout(8_000) })).proctored);
  } catch (error) {
    console.error("[proctor] could not read proctored tests:", error instanceof Error ? error.message : error);
  }
  return lastKnown ?? new Set();
}

export async function isProctored(assessmentId: string) {
  return (await proctoredAssessmentIds()).has(assessmentId);
}

/**
 * A new version of a test is a new test to the proctor service, so when one replaces another the setting has to go
 * with it; otherwise a proctored class would sit version 2 unwatched. Returns what to tell the person, if anything.
 */
export async function carryProctoring(replacedIds: string[], newId: string, by: string): Promise<string> {
  if (!proctorConfigured() || !replacedIds.length) return "";
  try {
    const on = new Set((await call<{ proctored: string[] }>("/api/app/tests")).proctored);
    if (on.has(newId) || !replacedIds.some((id) => on.has(id))) return "";
    await setProctored(newId, true, by);
    return " It stays proctored, like the version it replaces.";
  } catch (error) {
    console.error("[proctor] could not carry the proctoring setting over:", error instanceof Error ? error.message : error);
    return " Please check Proctoring in the menu: whether this version is proctored could not be confirmed.";
  }
}

export function setProctored(assessmentId: string, proctored: boolean, by: string) {
  return call(`/api/app/tests/${encodeURIComponent(assessmentId)}`, { method: "PUT", json: { proctored, by } });
}

export type ProctorConfig = { mode: "watch" | "enforce"; threshold: number };

export function proctorConfig() {
  return call<ProctorConfig>("/api/app/config");
}

export function setProctorConfig(config: ProctorConfig, by: string) {
  return call<ProctorConfig>("/api/app/config", { method: "PUT", json: { ...config, by } });
}

// ── test photos (the service calls them references) ──

export type ProctorRef = {
  id: string;
  person_id: string;
  name: string | null;
  email: string | null;
  approver_email: string | null;
  status: "pending" | "approved" | "rejected" | "replaced" | "unverified";
  /** "profile": the person's own LMS photo, taken over as it is. "live": taken for tests, with a head turn. */
  source: "live" | "profile";
  /** Why a photo still waits for someone although photos are pre-approved. */
  issues: string[];
  duplicates: Array<{ person_id: string; name: string | null; score: number }>;
  decided_by: string | null;
  decided_at: string | null;
  reason: string | null;
  created_at: string;
};

export function listRefs(filter: { id?: string; personId?: string; status?: string; approverEmail?: string; limit?: number } = {}) {
  const params = new URLSearchParams();
  if (filter.id) params.set("id", filter.id);
  if (filter.personId) params.set("person_id", filter.personId);
  if (filter.status) params.set("status", filter.status);
  if (filter.approverEmail) params.set("approver_email", filter.approverEmail);
  if (filter.limit) params.set("limit", String(filter.limit));
  return call<{ refs: ProctorRef[] }>(`/api/app/refs?${params}`).then((data) => data.refs);
}

export type RefImages = { straight: string; turn_a: string; turn_b: string };

export function createRef(person: { code: string; name: string; email: string; approverEmail: string | null }, images: RefImages) {
  return call<{ ok: true; id: string; status: ProctorRef["status"]; duplicates: ProctorRef["duplicates"] }>("/api/app/refs", {
    json: { person_id: person.code, kind: "employee", name: person.name, email: person.email, approver_email: person.approverEmail, ...images },
    signal: AbortSignal.timeout(30_000),
  });
}

export function decideRef(refId: string, decision: "approve" | "reject", by: string, reason?: string) {
  return call(`/api/app/refs/${encodeURIComponent(refId)}/decide`, { json: { decision, by, reason } });
}

/**
 * Who approves a person's test photo: their reporting manager, found through the employee master. Null when the
 * master has no manager (or no e-mail for them); an LMS admin approves those.
 */
export async function approverEmailFor(employeeCode: string): Promise<string | null> {
  if (!masterConfigured()) return null;
  try {
    const self = (await fetchMasterByCodes([employeeCode])).get(employeeCode);
    const managerCode = self?.reporting_manager_code?.trim();
    if (!managerCode || managerCode.toUpperCase() === employeeCode.toUpperCase()) return null;
    const manager = (await fetchMasterByCodes([managerCode])).get(managerCode);
    return manager?.official_email_id?.trim().toLowerCase() || null;
  } catch (error) {
    console.error("[proctor] reporting manager lookup failed:", error instanceof Error ? error.message : error);
    return null;
  }
}

// ── sessions ──

type Person = { code: string; name: string; email: string };
export type SessionGrant = { session_id: string; token: string; status: string; mode: string; has_reference: boolean; need_photo?: boolean };

/** The person's compulsory LMS photo, with a name for this very picture (a locked or unlocked one is the same picture). */
async function lmsPhoto(userId: string) {
  const row = await db.userPhoto.findUnique({ where: { userId }, select: { image: true } });
  return row ? { image: row.image, version: createHash("sha256").update(row.image).digest("hex").slice(0, 40) } : null;
}

/**
 * Hands the LMS photo to the service to compare with (Dr Bhoon, 2026-12-25: photos employees have given LMS count
 * as approved; they are audited separately). False when the picture has no single clear face.
 */
export async function shareLmsPhoto(userId: string, person: Person, photo?: Awaited<ReturnType<typeof lmsPhoto>>): Promise<boolean> {
  return await handOverLmsPhoto(userId, person, photo) === "used";
}

/** The same, telling a picture that cannot be used from a service that did not answer. */
export async function handOverLmsPhoto(userId: string, person: Person, photo?: Awaited<ReturnType<typeof lmsPhoto>>): Promise<"used" | "unusable" | "unknown"> {
  const given = photo ?? await lmsPhoto(userId);
  if (!given) return "unknown";
  try {
    await call("/api/app/refs/profile", {
      json: { person_id: person.code, name: person.name, email: person.email, image: await asJpegUrl(given.image), version: given.version },
    });
    return "used";
  } catch (error) {
    if (error instanceof ProctorError && error.status === 422) return "unusable";
    console.error("[proctor] could not share an LMS photo:", error instanceof Error ? error.message : error);
    return "unknown";
  }
}

/** The service reads JPEG only. */
async function asJpegUrl(image: Uint8Array) {
  return `data:image/jpeg;base64,${(await sharp(image).jpeg({ quality: 92 }).toBuffer()).toString("base64")}`;
}

/**
 * Does this picture show one clear face? `usable`: tests can compare with it. `issues`: what a new photo should do
 * better (REF_ISSUE_WORDS). Null when the service cannot say; nobody is kept out of LMS for that.
 */
export async function checkPhoto(image: Uint8Array): Promise<{ usable: boolean; issues: string[] } | null> {
  if (!proctorConfigured()) return null;
  try {
    return await call<{ usable: boolean; issues: string[] }>("/api/app/photo-check", { json: { image: await asJpegUrl(image) }, signal: AbortSignal.timeout(10_000) });
  } catch (error) {
    console.error("[proctor] could not check a photo:", error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * Before a proctored test is started: can this person be compared with a photo at all? If their LMS photo shows no
 * clear face and they have no test photo either, anyone could take the test for them, so they are asked for a new LMS
 * photo first. False means just that. A service that does not answer keeps nobody from a test.
 */
export async function hasPhotoToCompare(userId: string, person: Person): Promise<boolean> {
  if (await handOverLmsPhoto(userId, person) !== "unusable") return true;
  try {
    return (await listRefs({ personId: person.code, status: "approved", limit: 1 })).length > 0;
  } catch {
    return true;
  }
}

/** Opens (or, on a reload, reopens) the session of an attempt, first making sure there is a photo to compare with. */
export async function openWatchedSession(attempt: { id: string; title: string }, userId: string, person: Person): Promise<SessionGrant> {
  const photo = await lmsPhoto(userId);
  const open = () => call<SessionGrant>("/api/app/sessions", {
    json: { test_id: attempt.id, test_name: attempt.title, person_id: person.code, kind: "employee", name: person.name, email: person.email, photo_version: photo?.version },
  });
  const grant = await open();
  return grant.need_photo && await shareLmsPhoto(userId, person, photo) ? open() : grant;
}

export type FinishedAttempt = {
  id: string; startedAt: Date; assessment: { id: string; title: string };
  person: { code: string; name: string; email: string };
};

/**
 * Best effort: a submitted test is never held back because the proctor did not answer. The test and the person go
 * along so that a sitting the service never heard of (it was down when the test was opened) is listed as not watched.
 */
export async function finishSession(attempt: FinishedAttempt) {
  if (!proctorConfigured()) return;
  try {
    await call("/api/app/sessions/finish", {
      json: {
        test_id: attempt.id, test_ref: attempt.assessment.id, test_name: attempt.assessment.title, started_at: attempt.startedAt.toISOString(),
        person_id: attempt.person.code, name: attempt.person.name, email: attempt.person.email,
      },
      signal: AbortSignal.timeout(5_000),
    });
  } catch (error) {
    console.error("[proctor] finish failed for attempt", attempt.id, error instanceof Error ? error.message : error);
  }
}

export type SessionRow = {
  id: string; test_id: string; test_name: string | null; person_id: string; name: string | null; email: string | null;
  mode: string; status: string; colour: "green" | "amber" | "red"; would_end: string | null; end_reason: string | null;
  created_at: string; started_at: string | null; ended_at: string | null; last_seen_at: string | null; flags: string[] | null;
  /** Still open, but nothing heard from the phone for over 2 minutes. */
  silent: boolean | null;
};

/** The newest sittings, or with `testId` (an attempt) just that one. */
export function listSessions(limit = 200, testId?: string) {
  return call<{ sessions: SessionRow[] }>(`/api/app/sessions?limit=${limit}${testId ? `&test_id=${encodeURIComponent(testId)}` : ""}`).then((data) => data.sessions);
}

export type SessionDetail = {
  session: SessionRow & { reference_id: string | null; threshold: number };
  reference: { source: ProctorRef["source"] } | null;
  frames: Array<{ id: number; at: string; trigger: string; face_count: number; score: number | null; yaw: number | null; decision: string; has_image: boolean }>;
  events: Array<{ at: string; type: string; detail: Record<string, unknown> }>;
  consent: { notice_version: string; accepted_at: string } | null;
  photo_hours?: number;                  // the service deletes each picture after this long; its result stays
};

export function sessionDetail(sessionId: string) {
  return call<SessionDetail>(`/api/app/sessions/${encodeURIComponent(sessionId)}`);
}

/** A face image, fetched for one named viewer (the service logs every view). */
export async function proctorImage(kind: "ref" | "frame", id: string, viewer: string) {
  if (!proctorConfigured()) throw new ProctorError("Proctoring is not set up on this server.", 503);
  const path = kind === "ref" ? `/api/app/refs/${encodeURIComponent(id)}/image` : `/api/app/frames/${encodeURIComponent(id)}/image`;
  const response = await fetch(`${env.PROCTOR_URL!.replace(/\/$/, "")}${path}?viewer=${encodeURIComponent(viewer)}`, {
    headers: { "X-Proctor-Key": env.PROCTOR_API_KEY! },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new ProctorError(`Image not available (${response.status})`, response.status);
  return response.arrayBuffer();
}

/** Words for the codes the service uses. */
export const REASON_WORDS: Record<string, string> = {
  moved_away: "Moved away from the test for over 10 seconds, or a third time",
  second_person: "Another person at the screen",
  identity_mismatch: "Face did not match, twice",
  reselfie_missed: "The second photo, after one that did not match, never came",
  app_switch: "Left the test twice (over 5 s each)",
  left_test: "Left the test once (over 5 s)",
  camera_off: "Camera off for over 30 s",
  offline_too_long: "Network lost for over 2 minutes",
  liveness_failed: "Head-turn check failed 3 times",
  start_mismatch: "Start selfie did not match the test photo",
  no_reference: "No usable photo of the person: compared with the start selfie",
  face_unconfirmed: "Submitted after a photo that did not match, before another could be taken",
  no_face_twice: "Out of camera for over 30 s, twice",
  not_watched: "Not watched: the camera checks never started",
  no_contact: "Network lost: nothing heard from the phone for over 3 minutes",
  no_photos: "No check photo arrived for several minutes",
  camera_unavailable: "Took the test without a camera",
  check_failed: "Start photos could not be sent; took the test without the camera",
  start_face_unclear: "No single clear face in the start photos, 3 times",
  reselfie_not_sent: "A second photo could not be sent",
  phone_seen: "A mobile phone was seen in the camera: look at the photo",
  moved: "Moved away from the test, up to 10 seconds, not more than twice",
  two_people: "Another person was in one photo: look at it",
  face_unclear: "No clear face in the check photos for about 3 minutes",
  released: "Stopped, then let go on by an administrator",
  focus_lost: "Something else was opened over or beside the test (over 5 s)",
};

export const REF_ISSUE_WORDS: Record<string, string> = {
  no_face: "No face was found. Face the camera in good light.",
  more_than_one_face: "More than one face was in the picture. Only you should be in the frame.",
  too_far: "Your face is too small. Hold the phone closer.",
  blurred: "The picture is blurred. Hold the phone still, in good light.",
  not_facing: "Look straight at the camera for the first picture.",
  turn: "The head turn did not come through. Turn your head a little left, then right, when asked.",
};

/** What else was noted, without repeating the reason the test was (or would have been) stopped for. */
export function otherFlags(session: Pick<SessionRow, "flags" | "end_reason" | "would_end">): string[] {
  const said = new Set([session.end_reason, session.would_end]);
  return (session.flags ?? []).filter((flag) => !said.has(flag) && !(flag === "left_test" && said.has("app_switch"))
    && !(flag === "moved" && said.has("moved_away")) && !(flag === "two_people" && said.has("second_person")));
}
