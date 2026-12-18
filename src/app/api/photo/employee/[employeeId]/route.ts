import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { PHOTO_HEADERS } from "@/lib/photo-image";
import { routeUserWithRole } from "@/lib/route-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** An employee's photo, for an administrator looking at that employee. 404 when they have none. */
export async function GET(_request: Request, { params }: { params: Promise<{ employeeId: string }> }) {
  if (!(await routeUserWithRole(UserRole.ADMIN))) return new Response(null, { status: 401 });
  const { employeeId } = await params;
  const photo = await db.userPhoto.findFirst({ where: { user: { employeeId } }, select: { image: true } });
  if (!photo) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(photo.image), { headers: PHOTO_HEADERS });
}
