import { membersWorkbook } from "@/lib/kaushal-scheme-excel";
import { hasEffectiveRole } from "@/lib/roles";
import { currentUser } from "@/lib/session";

export const runtime = "nodejs";

export async function GET() {
  const user = await currentUser();
  if (!user || !hasEffectiveRole(user, "ADMIN")) return new Response("Forbidden", { status: 403 });
  return membersWorkbook();
}
