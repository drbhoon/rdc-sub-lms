/**
 * E-mails for the monthly trainee reports.
 *
 * Every send returns rather than throws: the caller stores the error against the trainee or supervisor it was for, so
 * HR can see exactly who did not get their link instead of one failure stopping the rest.
 */
import nodemailer from "nodemailer";
import { env } from "@/lib/env";
import { formatIstDate } from "@/lib/ist";
import { MAX_POINTS, RATING_LABEL, TRACK_NAME, isTrack } from "@/lib/trainee-report-rules";
import { escapeHtml } from "@/lib/trainee-report-render";
import type { ReportEvaluation } from "@/lib/trainee-report-ai";

let pooled: nodemailer.Transporter | null = null;

export const mailConfigured = () => Boolean(env.SMTP_HOST);

function transporter() {
  pooled ??= nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
    pool: true,
    maxConnections: 3,
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return pooled;
}

export type MailResult = { ok: true } | { ok: false; error: string };

async function send(message: { to: string; cc?: string; subject: string; html: string; attachments?: { filename: string; content: Uint8Array | Buffer }[] }): Promise<MailResult> {
  if (!mailConfigured()) return { ok: false, error: "E-mail is not configured (SMTP_HOST)." };
  try {
    await transporter().sendMail({
      from: env.SMTP_FROM,
      to: message.to,
      // A copy to someone already in To would arrive twice.
      cc: message.cc && message.cc.toLowerCase() !== message.to.toLowerCase() ? message.cc : undefined,
      subject: message.subject,
      html: message.html,
      attachments: message.attachments?.map((a) => ({ filename: a.filename, content: Buffer.from(a.content) })),
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Send failed" };
  }
}

const frame = (body: string) => `<div style="font-family: Arial, sans-serif; font-size: 14px; color: #1e293b; max-width: 620px; line-height: 1.6;">
${body}
<p style="margin-top: 28px; color: #64748b; font-size: 12px;">RDC Concrete (India) Ltd — HR. This is an automated message.</p>
</div>`;

const button = (href: string, label: string) => `<p style="margin: 22px 0;"><a href="${escapeHtml(href)}" style="background: #2E7D32; color: #fff; padding: 11px 22px; border-radius: 6px; text-decoration: none; font-weight: bold;">${escapeHtml(label)}</a></p>
<p style="font-size: 12px; color: #64748b;">If the button does not work, copy this link into your browser:<br>${escapeHtml(href)}</p>`;

const trackName = (track: string) => (isTrack(track) ? TRACK_NAME[track] : track);

type CycleBits = { track: string; periodLabel: string; submitBy: Date; reviewBy: Date };

export function sendTraineeInvite({ a, cycle, link, kind = "invite" }: {
  a: { traineeName: string; traineeEmail: string; reopenUntil: Date | null };
  cycle: CycleBits; link: string; kind?: "invite" | "reminder" | "reopen";
}) {
  const track = trackName(cycle.track);
  const until = formatIstDate(a.reopenUntil && a.reopenUntil > cycle.submitBy ? a.reopenUntil : cycle.submitBy);
  const period = escapeHtml(cycle.periodLabel);
  const lead = {
    invite: `Please upload your <strong>${track} monthly progress report for ${period}</strong> using the link below.`,
    reminder: `This is a reminder that your <strong>${track} monthly progress report for ${period}</strong> has not been uploaded yet.`,
    reopen: `Your link to upload the <strong>${track} monthly progress report for ${period}</strong> has been reopened.`,
  }[kind];
  const subject = {
    invite: `Upload your monthly report — ${cycle.periodLabel}`,
    reminder: `Reminder: monthly report due ${until}`,
    reopen: `Monthly report link reopened — ${cycle.periodLabel}`,
  }[kind];
  return send({
    to: a.traineeEmail,
    subject,
    html: frame(`<p>Dear ${escapeHtml(a.traineeName)},</p>
<p>${lead}</p>
<p>The last date is <strong>${until}</strong>. You may upload a PDF, Word file or photo of your report, and replace it as often as you like until then.</p>
${button(link, "Upload my report")}`),
  });
}

/** `cc`: the HR person who sent a reminder by hand gets a copy. */
export function sendSupervisorNotice({ sup, cycle, trainees, link, kind = "notice", cc }: {
  sup: { supervisorName: string; supervisorEmail: string };
  cycle: CycleBits;
  trainees: { traineeName: string; traineeCode: string; traineeLocation: string | null }[];
  link: string; kind?: "notice" | "reminder"; cc?: string;
}) {
  const list = trainees.map((t) => `<li>${escapeHtml(t.traineeName)} (${escapeHtml(t.traineeCode)})${t.traineeLocation ? ` — ${escapeHtml(t.traineeLocation)}` : ""}</li>`).join("");
  const reminder = kind === "reminder";
  return send({
    to: sup.supervisorEmail,
    cc,
    subject: reminder ? `Reminder: trainee reports awaiting your rating — due ${formatIstDate(cycle.reviewBy)}` : `Trainee reports ready for your review — ${cycle.periodLabel}`,
    html: frame(`<p>Dear ${escapeHtml(sup.supervisorName)},</p>
<p>${reminder ? "These" : "The"} ${trackName(cycle.track)} monthly reports for <strong>${escapeHtml(cycle.periodLabel)}</strong> from the trainees you supervise ${reminder ? "are still awaiting your rating" : "have been evaluated and are ready for your review"}:</p>
<ul>${list}</ul>
<p>For each one you can download the trainee's report and the AI assessment, then give your comments and a final rating out of 5. Please complete this by <strong>${formatIstDate(cycle.reviewBy)}</strong>.</p>
${button(link, "Review the reports")}`),
  });
}

export function sendResults({ a, cycle, pdf }: {
  a: { traineeName: string; traineeCode: string; traineeEmail: string; supervisorName: string; supervisorRating: number | null; supervisorComments: string | null; hrSpocName: string | null; aiResult: unknown };
  cycle: CycleBits; pdf: Uint8Array;
}) {
  const r = a.aiResult as ReportEvaluation;
  const rated = a.supervisorRating
    ? `<p><strong>Supervisor's rating:</strong> ${a.supervisorRating}/5 (${RATING_LABEL[a.supervisorRating] || ""}) — ${escapeHtml(a.supervisorName)}</p>
${a.supervisorComments ? `<p><strong>Supervisor's comments:</strong><br><span style="white-space: pre-wrap;">${escapeHtml(a.supervisorComments)}</span></p>` : ""}`
    : "<p><strong>Supervisor's rating:</strong> not given.</p>";
  const safeName = a.traineeName.replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "_") || a.traineeCode;
  return send({
    to: a.traineeEmail,
    subject: `Your monthly report evaluation — ${cycle.periodLabel}`,
    html: frame(`<p>Dear ${escapeHtml(a.traineeName)},</p>
<p>Your ${trackName(cycle.track)} monthly progress report for <strong>${escapeHtml(cycle.periodLabel)}</strong> has been evaluated.</p>
<p><strong>AI evaluation score:</strong> ${r.percent}% (${r.points}/${MAX_POINTS})</p>
${rated}
<p>The full evaluation report is attached. Use the roadmap at the end of it to plan next month.</p>
${a.hrSpocName ? `<p>For any questions, please contact your HR SPOC, <strong>${escapeHtml(a.hrSpocName)}</strong>.</p>` : ""}`),
    attachments: [{ filename: `Report_Evaluation_${safeName}_${cycle.periodLabel.replace(/\s+/g, "_")}.pdf`, content: pdf }],
  });
}
