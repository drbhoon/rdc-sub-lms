/**
 * The compulsory photo (Dr Bhoon, 2026-12-18): everybody who signs in to LMS
 * gives one picture, once, before they can use it. After that it is locked;
 * only an administrator can open it for a change, and the next save locks it
 * again.
 *
 * Pure rules, no database or image library, so they can be tested directly.
 * Re-drawing the picture is in lib/photo-image.ts.
 */

export type PhotoState = { exists: boolean; unlocked: boolean };

/** The person may save a photo now: they have none yet, or an administrator has opened it. */
export function mayChangePhoto(state: PhotoState): boolean {
  return !state.exists || state.unlocked;
}

/** Paths that stay open while a photo is missing, so the person can give one and sign out. */
const OPEN_WITHOUT_PHOTO = ["/photo", "/api/photo", "/api/auth/", "/api/view-as/", "/login", "/unauthorized"];

/** Whether a path may be used before the photo is given. */
export function openWithoutPhoto(path: string | null | undefined): boolean {
  if (!path) return false;
  return OPEN_WITHOUT_PHOTO.some((open) => path === open || path.startsWith(open.endsWith("/") ? open : `${open}/`));
}

/**
 * Must this request be sent to the photo page first? When they have no photo,
 * or an administrator has opened it for a change (that is why it was opened;
 * the administrator can withdraw it if it is not wanted).
 *
 * Not while an administrator is looking at somebody's account (view-only: they
 * can neither give nor need that person's photo), and not for a request that
 * has no signed-in person.
 */
export function photoRequired(input: { signedIn: boolean; viewingAs: boolean; hasPhoto: boolean; unlocked?: boolean }): boolean {
  return input.signedIn && !input.viewingAs && (!input.hasPhoto || Boolean(input.unlocked));
}

/** A browser data: URL holding a JPEG, PNG or WebP; the bytes inside, or null when it is anything else. */
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,([a-z\d+/=]+)$/i;
export const MAX_PHOTO_BYTES = 8_000_000;

export function decodePhotoDataUrl(value: unknown): Buffer | null {
  const match = typeof value === "string" ? DATA_URL.exec(value) : null;
  if (!match) return null;
  const raw = Buffer.from(match[2], "base64");
  return raw.length > 0 && raw.length <= MAX_PHOTO_BYTES ? raw : null;
}

export const PHOTO_SIZE = 320;

/** What is wrong with a photo, in words for the photo page (the codes are the proctor service's). */
const PHOTO_ISSUES: Record<string, string> = {
  no_face: "We cannot see your face in this photo. Face the camera in good light, with nothing covering your face.",
  more_than_one_face: "There is more than one face in this photo. Only you should be in it.",
  too_far: "Your face is too small in this photo. Hold the camera closer, or use Zoom below.",
  blurred: "This photo is blurred or too dark. Hold still, in good light, and take it again.",
  not_facing: "Look straight at the camera.",
};

/** The same for an administrator's list, about somebody else. */
const PHOTO_ISSUES_SHORT: Record<string, string> = { no_face: "no face can be seen", more_than_one_face: "more than one face", too_far: "the face is too small" };

export function photoProblemShort(issues: string[]): string {
  return PHOTO_ISSUES_SHORT[issues[0]] ?? "no clear face";
}

export function photoProblem(issues: string[]): string {
  return issues.map((issue) => PHOTO_ISSUES[issue]).filter(Boolean).join(" ") || "This photo does not show your face clearly. Please take another.";
}

/** Asked for by LMS itself because the saved photo shows no clear face, rather than opened by an administrator. */
export function askedForClearer(photo: { unlockedAt: Date | null; unlockedById: string | null }): boolean {
  return Boolean(photo.unlockedAt && !photo.unlockedById);
}
