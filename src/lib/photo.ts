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
