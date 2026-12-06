import { db } from "@/lib/db";
import { TRACK_NAME, canUpload, isTrack, uploadDeadline } from "@/lib/trainee-report-rules";
import { jsonError } from "@/lib/trainee-report-service";

export const runtime = "nodejs";

/** A trainee's own link: who it is for and whether they can still upload. The token is the only key, so nothing else is returned. */
export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }) {
  const a = await db.reportAssignment.findUnique({
    where: { token: String((await params).token) },
    select: { traineeName: true, traineeCode: true, reopenUntil: true, fileName: true, fileSize: true, submittedAt: true, cycle: { select: { track: true, periodLabel: true, submitBy: true } } },
  });
  if (!a) return jsonError("This link is not valid. Please check it, or ask HR for a new one.", 404);
  return Response.json({
    traineeName: a.traineeName,
    traineeCode: a.traineeCode,
    track: isTrack(a.cycle.track) ? TRACK_NAME[a.cycle.track] : a.cycle.track,
    periodLabel: a.cycle.periodLabel,
    deadline: uploadDeadline(a, a.cycle),
    canUpload: canUpload(a, a.cycle),
    submitted: a.submittedAt ? { fileName: a.fileName, submittedAt: a.submittedAt, fileSize: a.fileSize } : null,
  });
}
