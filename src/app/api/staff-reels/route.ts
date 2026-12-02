import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { reelFileProblem } from "@/lib/reels";
import { currentUser } from "@/lib/session";
import {
  mp4DurationSeconds, staffReelLengthOk, staffReelMonth,
  STAFF_REEL_MAX_BYTES, STAFF_REEL_MAX_PER_MONTH, STAFF_REEL_MAX_SECONDS,
} from "@/lib/staff-reels";
import { storage } from "@/lib/storage";

export const runtime = "nodejs";

function json(body: object, status = 200) {
  return Response.json(body, { status });
}

/**
 * A member of staff uploads a reel. Anyone signed in with an employee record may. It waits for an
 * administrator and is not shown to anyone else until approved.
 *
 * The length is read from the file itself, not taken from the browser's word for it.
 */
export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return json({ message: "Please sign in." }, 401);
  if (user.viewingAs) return json({ message: "You are viewing another person's account, so nothing can be uploaded." }, 403);
  const employeeId = user.employeeId;
  if (!employeeId) return json({ message: "Reels are for staff with an employee record." }, 403);

  const month = staffReelMonth(new Date());
  const used = await db.staffReel.count({ where: { employeeId, uploadMonth: month } });
  if (used >= STAFF_REEL_MAX_PER_MONTH) {
    return json({ message: `You have already sent ${STAFF_REEL_MAX_PER_MONTH} reels this month. You can send more next month.` }, 400);
  }
  if (Number(request.headers.get("content-length") ?? 0) > STAFF_REEL_MAX_BYTES + 1_000_000) {
    return json({ message: `A reel must be under ${STAFF_REEL_MAX_BYTES / 1048576} MB.` }, 413);
  }

  const form = await request.formData().catch(() => null);
  // A body that cannot be read as a form arrived broken or cut short; saying "choose a file" would mislead.
  if (!form) return json({ message: "The video did not arrive complete. Please try sending it again." }, 400);
  const file = form.get("file");
  if (!(file instanceof File)) return json({ message: "Choose a video file." }, 400);
  const title = String(form.get("title") ?? "").trim().slice(0, 120);
  if (title.length < 3) return json({ message: "Give the reel a title of at least 3 letters." }, 400);
  const caption = String(form.get("caption") ?? "").trim().slice(0, 300) || null;

  if (file.size > STAFF_REEL_MAX_BYTES) return json({ message: `A reel must be under ${STAFF_REEL_MAX_BYTES / 1048576} MB.` }, 400);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const problem = reelFileProblem({ name: file.name, type: file.type, size: bytes.length }, bytes.slice(0, 16));
  if (problem) return json({ message: problem }, 400);
  const seconds = mp4DurationSeconds(bytes);
  if (seconds === null) return json({ message: "The length of this video could not be read. Please send a normal MP4 from your phone or computer." }, 400);
  if (!staffReelLengthOk(seconds)) {
    return json({ message: `This video is ${Math.round(seconds)} seconds long. A reel can be at most ${STAFF_REEL_MAX_SECONDS} seconds.` }, 400);
  }

  const key = `staff-reels/${employeeId}/${randomUUID()}.mp4`;
  await storage.put(key, bytes);
  // The count is checked again with a lock on this person, so two uploads at once cannot both take the last place.
  let reel;
  try {
    reel = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${employeeId}))`;
      if (await tx.staffReel.count({ where: { employeeId, uploadMonth: month } }) >= STAFF_REEL_MAX_PER_MONTH) return null;
      return tx.staffReel.create({
        data: { employeeId, title, caption, storedKey: key, sizeBytes: bytes.length, durationSeconds: seconds, uploadMonth: month },
      });
    });
  } catch (error) {
    // Nothing was recorded, so the stored file would belong to no one.
    await storage.delete(key).catch(() => undefined);
    throw error;
  }
  if (!reel) {
    await storage.delete(key).catch(() => undefined);
    return json({ message: `You have already sent ${STAFF_REEL_MAX_PER_MONTH} reels this month.` }, 400);
  }
  await audit(user.id, "STAFF_REEL_UPLOADED", "StaffReel", reel.id, { title, seconds, size: bytes.length });
  revalidatePath("/learn/reels");
  revalidatePath("/learn/send-reel");
  revalidatePath("/admin/reels");
  return json({ message: `Thank you. “${title}” has been sent for approval. You have ${STAFF_REEL_MAX_PER_MONTH - used - 1} left this month.` });
}
