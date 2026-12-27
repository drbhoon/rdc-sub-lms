import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { decodePhotoDataUrl, mayChangePhoto, photoProblem } from "@/lib/photo";
import { PHOTO_HEADERS, normalisePhoto } from "@/lib/photo-image";
import { checkPhoto } from "@/lib/proctor";
import { currentUser } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * /api/photo: the signed-in person's own photo (Dr Bhoon, 2026-12-18).
 *
 *   GET  the 320x320 WebP, or 404 when they have none
 *   PUT  { image: "data:image/jpeg;base64,..." } saves it, but only while they
 *        have none or an administrator has opened it for a change; the save
 *        locks it again (409 otherwise). It has to show one clear face (422
 *        otherwise): proctored tests compare with it, and a black picture was
 *        once accepted (2026-12-27)
 *
 * Only ever the photo of the person signed in: the account comes from the
 * session, never from the request.
 */

const answer = (status: number, message?: string) => (message ? Response.json({ error: message }, { status }) : new Response(null, { status }));

/** Changes only from a page of this site. */
function fromThisSite(request: Request): boolean {
  if (request.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    // Behind the platform's proxy the request URL is the container's; the Host header or APP_URL is the public one.
    const host = new URL(origin).host;
    return host === (request.headers.get("x-forwarded-host") ?? request.headers.get("host")) || host === new URL(env.APP_URL).host;
  } catch {
    return false;
  }
}

export async function GET() {
  const user = await currentUser();
  if (!user) return answer(401);
  const photo = await db.userPhoto.findUnique({ where: { userId: user.id }, select: { image: true } });
  if (!photo) return answer(404);
  return new Response(new Uint8Array(photo.image), { headers: PHOTO_HEADERS });
}

export async function PUT(request: Request) {
  if (!fromThisSite(request)) return answer(403, "Not allowed.");
  const user = await currentUser();
  if (!user) return answer(401, "Please sign in again.");
  // An administrator looking at somebody's account changes nothing there.
  if (user.viewingAs) return answer(403, "This is a view-only look at an account.");

  let body: { image?: unknown };
  try {
    body = await request.json();
  } catch {
    return answer(400, "Choose a JPEG, PNG or WebP photo.");
  }
  const raw = decodePhotoDataUrl(body.image);
  if (!raw) return answer(400, "Choose a JPEG, PNG or WebP photo, not too large.");

  const current = await db.userPhoto.findUnique({ where: { userId: user.id }, select: { unlockedAt: true } });
  if (!mayChangePhoto({ exists: Boolean(current), unlocked: Boolean(current?.unlockedAt) })) {
    return answer(409, "Your photo is saved and locked. Ask an administrator to allow a change.");
  }
  const image = await normalisePhoto(raw);
  if (!image) return answer(400, "The photo could not be read. Choose a JPEG or PNG.");
  // If the proctor service does not answer, the photo is taken: nobody is kept out of LMS for that. The check of all
  // saved photos, or the start of a proctored test, finds it later.
  const check = await checkPhoto(image);
  if (check?.issues.length) return answer(422, photoProblem(check.issues));
  const bytes = new Uint8Array(image);

  try {
    await db.userPhoto.upsert({
      where: { userId: user.id },
      create: { userId: user.id, image: bytes },
      // Saving locks it again.
      update: { image: bytes, unlockedAt: null, unlockedById: null },
    });
    await audit(user.id, current ? "PHOTO_CHANGED" : "PHOTO_ADDED", "User", user.id);
  } catch (error) {
    console.error("[photo] could not save:", (error as Error).message);
    return answer(500, "The photo could not be saved just now. Please try again.");
  }
  return answer(204);
}
