import { ClipboardCheck } from "lucide-react";
import { UserRole } from "@prisma/client";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AdminHero } from "@/components/admin-ui";
import { TraineeCycleBuilder } from "@/components/trainee-cycle-builder";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/session";
import { isTrack } from "@/lib/trainee-report-rules";

export default async function AddTraineesPage({ params }: { params: Promise<{ track: string; cycleId: string }> }) {
  await requireRole(UserRole.ADMIN);
  const { track, cycleId } = await params;
  if (!isTrack(track)) notFound();
  const cycle = await db.reportCycle.findUnique({ where: { id: cycleId }, include: { assignments: { select: { traineeCode: true } } } });
  if (!cycle || cycle.track !== track) notFound();
  // Trainees can be added only before the reports are evaluated.
  if (cycle.status !== "collecting") redirect(`/admin/assessments/${track}/${cycleId}`);
  return <main className="container">
    <AdminHero icon={ClipboardCheck} title={`Add trainees — ${cycle.periodLabel}`} subtitle="They are e-mailed their upload link as soon as you send.">
      <Link className="button hero-button" href={`/admin/assessments/${track}/${cycleId}`}>Cancel</Link>
    </AdminHero>
    <TraineeCycleBuilder track={track} cycle={{ id: cycle.id, periodLabel: cycle.periodLabel }} existingCodes={cycle.assignments.map((a) => a.traineeCode)} />
  </main>;
}
