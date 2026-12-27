"use server";

import { UserRole } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
import { photoProblemShort } from "@/lib/photo";
import { checkPhoto } from "@/lib/proctor";
import { requireRole } from "@/lib/session";

/**
 * An administrator lets one person replace their photo, once (Dr Bhoon,
 * 2026-12-18: the photo is locked after the first save and only an
 * administrator can allow a change). The person's next save locks it again.
 */
export async function allowPhotoChange(formData: FormData): Promise<void> {
  const actor = await requireRole(UserRole.ADMIN);
  const employeeId = String(formData.get("employeeId") ?? "");
  const photo = await db.userPhoto.findFirst({ where: { user: { employeeId } }, select: { userId: true } });
  if (!photo) return;
  await db.userPhoto.update({ where: { userId: photo.userId }, data: { unlockedAt: new Date(), unlockedById: actor.id } });
  await audit(actor.id, "PHOTO_CHANGE_ALLOWED", "User", photo.userId, { employeeId });
  revalidatePath(`/admin/learners/${employeeId}`);
}

/** Takes the permission back before it was used. */
export async function lockPhoto(formData: FormData): Promise<void> {
  const actor = await requireRole(UserRole.ADMIN);
  const employeeId = String(formData.get("employeeId") ?? "");
  const photo = await db.userPhoto.findFirst({ where: { user: { employeeId } }, select: { userId: true } });
  if (!photo) return;
  await db.userPhoto.update({ where: { userId: photo.userId }, data: { unlockedAt: null, unlockedById: null } });
  await audit(actor.id, "PHOTO_CHANGE_WITHDRAWN", "User", photo.userId, { employeeId });
  revalidatePath(`/admin/learners/${employeeId}`);
}

export type PhotoCheckResult = { checked: number; asked: { name: string; code: string; why: string }[]; next: string | null; error?: string };

const PHOTOS_AT_ONCE = 15;

/**
 * The next few saved photos, looked at for one clear face. Whoever has none is asked for a new one the next time they
 * open LMS: the photo is opened with nobody's name on it (askedForClearer), which is how the photo page tells this
 * from an administrator's own permission. Only pictures no test could compare with; a merely poor one stays.
 * Called again with `next` until that is null.
 */
export async function checkSavedPhotos(after: string | null): Promise<PhotoCheckResult> {
  const actor = await requireRole(UserRole.ADMIN);
  const photos = await db.userPhoto.findMany({
    where: { unlockedAt: null, user: { employee: { is: { status: "ACTIVE" } } }, ...(typeof after === "string" ? { userId: { gt: after } } : {}) },
    select: { userId: true, image: true, updatedAt: true, user: { select: { employee: { select: { name: true, employeeCode: true } } } } },
    orderBy: { userId: "asc" }, take: PHOTOS_AT_ONCE,
  });
  const asked: PhotoCheckResult["asked"] = [];
  let checked = 0;
  for (const photo of photos) {
    const result = await checkPhoto(photo.image);
    if (!result) return { checked, asked, next: null, error: "The proctoring service did not answer, so the check stopped. Please start it again in a minute." };
    checked += 1;
    if (result.usable) continue;
    // Not if they saved another one in the meantime.
    const { count } = await db.userPhoto.updateMany({ where: { userId: photo.userId, updatedAt: photo.updatedAt }, data: { unlockedAt: new Date(), unlockedById: null } });
    if (!count) continue;
    await audit(actor.id, "PHOTO_CLEARER_ASKED", "User", photo.userId, { issues: result.issues });
    asked.push({ name: photo.user.employee?.name ?? "-", code: photo.user.employee?.employeeCode ?? photo.userId, why: photoProblemShort(result.issues) });
  }
  return { checked, asked, next: photos.length === PHOTOS_AT_ONCE ? photos[photos.length - 1].userId : null };
}
