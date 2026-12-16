/** The e-mails about a supervised Kaushal sitting. The words only; sending is in the action. */
import { formatIst } from "./ist";

export type SittingDetails = {
  certification: string;
  opensAt: Date;
  closesAt: Date;
  venue: string | null;
  supervisor: { name: string; designation: string; location: string };
};

export type Message = { subject: string; text: string; html: string };

const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Paragraphs as plain text and as simple HTML, with the link last. */
function message(subject: string, name: string, paragraphs: string[], link: { url: string; label: string } | null): Message {
  const text = [`Dear ${name},`, ...paragraphs, ...(link ? [`${link.label}: ${link.url}`] : []), "Regards,\nRDC Learning"].join("\n\n");
  const html = [
    `<p>Dear ${escape(name)},</p>`,
    ...paragraphs.map((p) => `<p>${escape(p).replace(/\n/g, "<br/>")}</p>`),
    link ? `<p><a href="${escape(link.url)}">${escape(link.label)}</a></p>` : "",
    "<p>Regards,<br/>RDC Learning</p>",
  ].join("");
  return { subject, text, html };
}

const when = (d: Pick<SittingDetails, "opensAt" | "closesAt" | "venue">) =>
  `from ${formatIst(d.opensAt)} to ${formatIst(d.closesAt)}${d.venue ? ` at ${d.venue}` : ""}`;

export function learnerSittingMail(details: SittingDetails, learnerName: string, url: string): Message {
  const s = details.supervisor;
  return message(`Your ${details.certification} test is scheduled: ${formatIst(details.opensAt)}`, learnerName, [
    `Your ${details.certification} certification test is scheduled ${when(details)}.`,
    `It is taken under supervision. Your supervising manager is ${s.name} (${s.designation}, ${s.location}). The test opens only when they start it for you from their own sign-in.`,
    "Set A (30 multiple-choice questions) and Set B (10 scenario questions) are taken in the same sitting, so keep about an hour free. To speak your Set B answers instead of typing them, use a device with a microphone and the Chrome browser.",
  ], { url, label: "Open your test page" });
}

export function supervisorSittingMail(details: SittingDetails, learners: { name: string; code: string; location: string | null }[], url: string): Message {
  const list = learners.map((l) => `${l.name} (${l.code}${l.location ? `, ${l.location}` : ""})`).join("\n");
  return message(`You are supervising a ${details.certification} test: ${formatIst(details.opensAt)}`, details.supervisor.name, [
    `You have been chosen to supervise the ${details.certification} certification test ${when(details)}.`,
    `${learners.length === 1 ? "Learner" : "Learners"}:\n${list}`,
    "When the learner is ready and under your supervision, sign in to RDC Learning, open \"Supervise tests\" and press \"Start this learner's test\". Until you do, the test stays locked. Please stay with them until both sets are handed in.",
  ], { url, label: "Open Supervise tests" });
}

/** `about` names the learner when the reader is the supervisor. */
export function cancelledSittingMail(details: Pick<SittingDetails, "certification" | "opensAt">, name: string, about: string | null): Message {
  return message(`Cancelled: ${details.certification} test of ${formatIst(details.opensAt)}`, name, [
    `The ${details.certification} test scheduled for ${formatIst(details.opensAt)}${about ? ` for ${about}` : ""} has been cancelled or moved. If a new time is set you will get another e-mail.`,
  ], null);
}
