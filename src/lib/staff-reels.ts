/**
 * Staff reels: the rules, in one place, so the upload page, the server checks and the tests all say the same.
 *
 * Relative imports only: this file is exercised by vitest and has no database or framework in it.
 */
export const STAFF_REEL_MAX_SECONDS = 30;
/** A phone's "30 second" clip is often 30.04: a little give, but the rule shown to people stays 30. */
export const STAFF_REEL_SECONDS_GIVE = 0.5;
export const STAFF_REEL_MAX_PER_MONTH = 5;
export const STAFF_REEL_MAX_BYTES = 40 * 1024 * 1024;
export const STAFF_REEL_APPROVAL_STARS = 2;
export const STAFF_REEL_LIKES_PER_STAR = 100;
export const STAFF_REEL_MAX_RATING = 10;
export const STAFF_REEL_PAGE = 8;

/** Shown on the Upload reels page. Nothing here mentions the rating: the uploader never sees it. */
export const STAFF_REEL_RULES: string[] = [
  `Keep it to ${STAFF_REEL_MAX_SECONDS} seconds or less.`,
  "It must be relevant to RDC: our work, plants, safety, quality, customers, learning or people. No personal, political, religious or commercial content.",
  "An administrator checks every reel before it goes live. You will see it as Waiting, Live or Not approved.",
  `You can upload up to ${STAFF_REEL_MAX_PER_MONTH} reels in a calendar month. A reel counts for the month it was sent, even if it is later removed or not approved.`,
  "Everyone can like a reel (one like each). There are no dislikes and no comments.",
  `You earn ${STAFF_REEL_APPROVAL_STARS} Prerna Stars when your reel is approved, and 1 more Prerna Star for every ${STAFF_REEL_LIKES_PER_STAR} likes it gets. Each Star is e-mailed to you and added to your Prerna Stars.`,
  "You can remove your own reel at any time. Stars you have already earned stay with you.",
  `MP4 video only, up to ${STAFF_REEL_MAX_BYTES / 1048576} MB.`,
];

/** The India calendar month a moment falls in, "2026-12". */
export function staffReelMonth(now: Date): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 7);
}

/** Whether a length in seconds is within the limit. */
export function staffReelLengthOk(seconds: number): boolean {
  return Number.isFinite(seconds) && seconds > 0 && seconds <= STAFF_REEL_MAX_SECONDS + STAFF_REEL_SECONDS_GIVE;
}

/** The 1-10 rating an administrator typed, or null if it is not one. */
export function parseRating(value: unknown): number | null {
  const text = String(value ?? "").trim();
  if (!/^\d{1,2}$/.test(text)) return null;
  const rating = Number(text);
  return rating >= 1 && rating <= STAFF_REEL_MAX_RATING ? rating : null;
}

/** The like milestones a reel has reached: 100 likes is milestone 1, 200 is milestone 2, ... */
export function likeMilestones(likes: number): number[] {
  const reached = Math.floor(Math.max(0, likes) / STAFF_REEL_LIKES_PER_STAR);
  return Array.from({ length: reached }, (_, index) => index + 1);
}

/**
 * The length of an MP4, read from its own header (the `mvhd` box inside `moov`), so a length the browser claims
 * cannot be trusted over what the file says. Null if the file cannot be read as an MP4.
 */
export function mp4DurationSeconds(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = (at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);

  function find(start: number, end: number, wanted: string): { body: number; end: number } | null {
    let at = start;
    while (at + 8 <= end) {
      let size = view.getUint32(at);
      let header = 8;
      if (size === 1) {
        if (at + 16 > end) return null;
        size = Number(view.getBigUint64(at + 8));
        header = 16;
      } else if (size === 0) size = end - at;
      if (size < header || at + size > end) return null;
      if (type(at + 4) === wanted) return { body: at + header, end: at + size };
      at += size;
    }
    return null;
  }

  const moov = find(0, bytes.byteLength, "moov");
  if (!moov) return null;
  const mvhd = find(moov.body, moov.end, "mvhd");
  if (!mvhd) return null;
  const version = bytes[mvhd.body];
  let timescale: number;
  let duration: number;
  if (version === 1) {
    if (mvhd.body + 32 > mvhd.end) return null;
    timescale = view.getUint32(mvhd.body + 20);
    duration = Number(view.getBigUint64(mvhd.body + 24));
  } else {
    if (mvhd.body + 20 > mvhd.end) return null;
    timescale = view.getUint32(mvhd.body + 12);
    duration = view.getUint32(mvhd.body + 16);
  }
  if (!timescale || !Number.isFinite(duration)) return null;
  return duration / timescale;
}
