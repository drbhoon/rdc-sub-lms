"use server";

import { UserRole } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { audit } from "@/lib/audit";
import { db } from "@/lib/db";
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
