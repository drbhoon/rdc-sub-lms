import { ClipboardCheck } from "lucide-react";
import { UserRole } from "@prisma/client";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminHero } from "@/components/admin-ui";
import { TraineeCycleDetail } from "@/components/trainee-cycle-detail";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { TRACK_MENU, isTrack } from "@/lib/trainee-report-rules";

export default async function CyclePage({ params }: { params: Promise<{ track: string; cycleId: string }> }) {
  await requireRole(UserRole.ADMIN);
  const { track, cycleId } = await params;
  if (!isTrack(track)) notFound();
  const cycle = await db.reportCycle.findUnique({ where: { id: cycleId }, select: { track: true } });
  if (!cycle || cycle.track !== track) notFound();
  return <main className="container">
    <AdminHero icon={ClipboardCheck} title={TRACK_MENU[track]} subtitle="Uploads, AI evaluations, supervisor ratings and results for one month.">
      <Link className="button hero-button" href={`/admin/assessments/${track}`}>All cycles</Link>
    </AdminHero>
    <TraineeCycleDetail cycleId={cycleId} />
  </main>;
}
