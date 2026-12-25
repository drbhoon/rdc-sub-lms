/** The e-mails about an employee's request to join a course. Pure, so they can be tested. */

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

const base = (appUrl: string) => appUrl.replace(/\/$/, "");

export type RequestReceivedEmail = {
  adminName: string;
  employeeName: string;
  employeeCode: string;
  courseTitle: string;
  reason: string | null;
};

/** To each Admin and Super Admin: somebody has asked for a course, and where to approve it. */
export function requestReceivedMessage(input: RequestReceivedEmail, appUrl: string) {
  const link = `${base(appUrl)}/admin/enrolment-requests`;
  const subject = `RDC Learning: ${input.employeeName} has asked to join ${input.courseTitle}`;
  const text = [
    `Dear ${input.adminName},`,
    "",
    `${input.employeeName} (${input.employeeCode}) has asked to be enrolled on "${input.courseTitle}".`,
    ...(input.reason ? [`Their reason: ${input.reason}`] : []),
    "",
    `Approve or decline the request here: ${link}`,
    "",
    "Regards,",
    "RDC Learning",
  ].join("\n");
  const html = `<p>Dear ${escapeHtml(input.adminName)},</p>`
    + `<p><strong>${escapeHtml(input.employeeName)}</strong> (${escapeHtml(input.employeeCode)}) has asked to be enrolled on <strong>${escapeHtml(input.courseTitle)}</strong>.</p>`
    + (input.reason ? `<p>Their reason: ${escapeHtml(input.reason)}</p>` : "")
    + `<p><a href="${link}">Approve or decline the request</a></p><p>Regards,<br/>RDC Learning</p>`;
  return { subject, text, html };
}

export type RequestDeclinedEmail = {
  employeeName: string;
  courseTitle: string;
  note: string | null;
};

/** To the employee, when their request is declined. (An approved request sends the course's usual enrolment e-mail.) */
export function requestDeclinedMessage(input: RequestDeclinedEmail, appUrl: string) {
  const link = `${base(appUrl)}/learn/request`;
  const subject = `RDC Learning: your request for ${input.courseTitle}`;
  const text = [
    `Dear ${input.employeeName},`,
    "",
    `Your request to join "${input.courseTitle}" was not approved this time.`,
    ...(input.note ? [`Note from the administrator: ${input.note}`] : []),
    "",
    `You can see your requests here: ${link}`,
    "",
    "Regards,",
    "RDC Learning",
  ].join("\n");
  const html = `<p>Dear ${escapeHtml(input.employeeName)},</p>`
    + `<p>Your request to join <strong>${escapeHtml(input.courseTitle)}</strong> was not approved this time.</p>`
    + (input.note ? `<p>Note from the administrator: ${escapeHtml(input.note)}</p>` : "")
    + `<p><a href="${link}">See your requests</a></p><p>Regards,<br/>RDC Learning</p>`;
  return { subject, text, html };
}
