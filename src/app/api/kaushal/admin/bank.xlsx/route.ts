import { bankWorkbook } from "@/lib/kaushal-banks";
import { isKaushalType } from "@/lib/kaushal-rules";
import { hasEffectiveRole } from "@/lib/roles";
import { currentUser } from "@/lib/session";

export const runtime = "nodejs";

/** One certification's Set A or Set B question bank as Excel, in the columns the upload reads. For HR (it holds the right answers). */
export async function GET(request: Request) {
  const user = await currentUser();
  if (!user || !hasEffectiveRole(user, "ADMIN")) return new Response("Forbidden", { status: 403 });
  const params = new URL(request.url).searchParams;
  const type = params.get("type");
  const set = params.get("set");
  if (!isKaushalType(type) || (set !== "A" && set !== "B")) return new Response("Which bank? Give type and set (A or B).", { status: 400 });
  return bankWorkbook(type, set);
}
