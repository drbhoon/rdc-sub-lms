import { ClipboardCheck } from "lucide-react";
import { UserRole } from "@prisma/client";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AdminHero } from "@/components/admin-ui";
import { TraineeCycleBuilder } from "@/components/trainee-cycle-builder";
import { requireRole } from "@/lib/session";
import { TRACK_NAME, isTrack } from "@/lib/trainee-report-rules";

export default async function NewCyclePage({ params }: { params: Promise<{ track: string }> }) {
  await requireRole(UserRole.ADMIN);
  const { track } = await params;
  if (!isTrack(track)) notFound();
  return <main className="container">
    <AdminHero icon={ClipboardCheck} title={`New ${TRACK_NAME[track]} report cycle`} subtitle="Choose the month and dates, pick the trainees, and give each a supervisor and an HR SPOC. Their links are e-mailed when you send.">
      <Link className="button hero-button" href={`/admin/assessments/${track}`}>Cancel</Link>
    </AdminHero>
    <TraineeCycleBuilder track={track} />
  </main>;
}
