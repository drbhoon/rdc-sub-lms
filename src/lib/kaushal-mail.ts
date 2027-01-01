/** The Kaushal e-mails. Pure, so the wording can be tested and shown. */
import { FUNCTION_NAME, MARKS, type Colour, type KaushalFunction } from "./kaushal-scheme";

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

const COLOUR_HEX: Record<Colour, string> = { GREEN: "#2e9e4f", YELLOW: "#c99a06", RED: "#d64545" };
const colourWord = (colour: Colour) => colour[0] + colour.slice(1).toLowerCase();
const list = (names: string[]) => names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
const base = (appUrl: string) => appUrl.replace(/\/$/, "");

/** The link that adds a Kaushal course (or all open ones) straight after sign-in: /learn/kaushal/add/<function>. */
export const addLink = (appUrl: string, fn: KaushalFunction | "all") => `${base(appUrl)}/learn/kaushal/add/${fn}`;
/** One "Add" link per course, and one for all of them when there are two or more. */
function addLinesText(appUrl: string, offer: KaushalFunction[]) {
  return [
    ...offer.map((fn) => `  Add Kaushal ${FUNCTION_NAME[fn]}: ${addLink(appUrl, fn)}`),
    ...(offer.length > 1 ? [`  Add all of them: ${addLink(appUrl, "all")}`] : []),
  ];
}
function addLinksHtml(appUrl: string, offer: KaushalFunction[]) {
  return [
    ...offer.map((fn) => `<a href="${addLink(appUrl, fn)}">Add Kaushal ${FUNCTION_NAME[fn]}</a>`),
    ...(offer.length > 1 ? [`<a href="${addLink(appUrl, "all")}">Add all of them</a>`] : []),
  ].join(" &nbsp;|&nbsp; ");
}
const ONE_CLICK = "Click a link to add the course; it is added as soon as you sign in.";

export type EnrolledMail = {
  name: string;
  /** The course they were put on. */
  enrolled: { fn: KaushalFunction; courseId: string };
  /** The others still to turn Green that they may add. */
  offer: KaushalFunction[];
  /** The LMS chose it: nothing was chosen within a week of the invitation. */
  chosenByLms?: boolean;
};

/** Put on a Kaushal course; with more left, the choice of one, two or all. */
export function enrolledMessage(input: EnrolledMail, appUrl: string) {
  const course = `Kaushal ${FUNCTION_NAME[input.enrolled.fn]}`;
  const courseLink = `${base(appUrl)}/learn/courses/${input.enrolled.courseId}`;
  const others = input.offer.map((fn) => `Kaushal ${FUNCTION_NAME[fn]}`);
  const subject = `Kaushal: you are enrolled in ${course}`;
  const choiceText = others.length
    ? [`You are not yet Green in ${list(others)} either. You may take ${others.length === 1 ? "it" : "one, two or all of them"} now as well. ${ONE_CLICK}`, ...addLinesText(appUrl, input.offer), ""]
    : [];
  const text = [
    `Dear ${input.name},`,
    "",
    input.chosenByLms
      ? `You did not choose a Kaushal course within a week, so you have been enrolled in ${course} on RDC Learning.`
      : `You have been enrolled in ${course} on RDC Learning, as part of the Kaushal scheme.`,
    "Finish the course, then take its Kaushal test on your own whenever you are ready. The test is proctored: your camera watches while you answer.",
    "",
    `Open the course: ${courseLink}`,
    "",
    ...choiceText,
    "Green is 76.7% (23 of 30) and above, Yellow 63% to 76.7%, Red below.",
    "",
    "Regards,",
    "RDC Learning",
  ].join("\n");
  const choiceHtml = others.length
    ? `<p>You are not yet Green in <strong>${escapeHtml(list(others))}</strong> either. You may take ${others.length === 1 ? "it" : "one, two or all of them"} now as well. ${ONE_CLICK}</p><p>${addLinksHtml(appUrl, input.offer)}</p>`
    : "";
  const html = `<p>Dear ${escapeHtml(input.name)},</p><p>${input.chosenByLms ? `You did not choose a Kaushal course within a week, so you have been enrolled in <strong>${course}</strong> on RDC Learning.` : `You have been enrolled in <strong>${course}</strong> on RDC Learning, as part of the Kaushal scheme.`}</p><p>Finish the course, then take its Kaushal test on your own whenever you are ready. The test is proctored: your camera watches while you answer.</p><p><a href="${courseLink}">Open the course</a></p>${choiceHtml}<p>Green is 76.7% (23 of 30) and above, Yellow 63% to 76.7%, Red below.</p><p>Regards,<br/>RDC Learning</p>`;
  return { subject, text, html };
}

export type InviteMail = {
  name: string;
  /** The Kaushal courses they still need, in their order (published ones only). */
  offer: KaushalFunction[];
  /** What the LMS will put them on if they choose nothing, and when. */
  backstop: { fn: KaushalFunction | null; date: string };
};

/** A new member: choose one, two or all of the Kaushal courses within a week. */
export function inviteMessage(input: InviteMail, appUrl: string) {
  const choose = `${base(appUrl)}/learn/kaushal`;
  const names = input.offer.map((fn) => `Kaushal ${FUNCTION_NAME[fn]}`);
  const subject = "Kaushal: choose your course";
  const all = names.length > 1;
  const fallback = input.backstop.fn ? `If you have not chosen by ${input.backstop.date}, you will be enrolled in Kaushal ${FUNCTION_NAME[input.backstop.fn]}.` : "";
  const text = [
    `Dear ${input.name},`,
    "",
    `You are now part of the Kaushal scheme. You still need to turn Green in ${list(names)}.`,
    `Choose ${all ? "one, two or all of them" : "it"} to start with. ${ONE_CLICK}`,
    ...addLinesText(appUrl, input.offer),
    `Your Kaushal page: ${choose}`,
    fallback,
    "",
    "Each course ends in a Kaushal test you take on your own; it is proctored. Green is 76.7% (23 of 30) and above, Yellow 63% to 76.7%, Red below.",
    "",
    "Regards,",
    "RDC Learning",
  ].filter((line, index, lines) => line !== "" || lines[index - 1] !== "").join("\n");
  const html = `<p>Dear ${escapeHtml(input.name)},</p><p>You are now part of the Kaushal scheme. You still need to turn Green in <strong>${escapeHtml(list(names))}</strong>.</p><p>Choose ${all ? "one, two or all of them" : "it"} to start with. ${ONE_CLICK}</p><p>${addLinksHtml(appUrl, input.offer)}</p>${fallback ? `<p>${escapeHtml(fallback)}</p>` : ""}<p><a href="${choose}">Your Kaushal page</a></p><p>Each course ends in a Kaushal test you take on your own; it is proctored. Green is 76.7% (23 of 30) and above, Yellow 63% to 76.7%, Red below.</p><p>Regards,<br/>RDC Learning</p>`;
  return { subject, text, html };
}

export type WeeklyMail = {
  name: string;
  colours: Record<KaushalFunction, Colour>;
  required: KaushalFunction[];
  score: number;
  target: { text: string; met: boolean };
  /** Enrolled and still to finish: the course to open. */
  toFinish: { fn: KaushalFunction; courseId: string }[];
  /** Used up: when the next attempt opens. */
  retakeOn: { fn: KaushalFunction; date: string }[];
  /** Not enrolled yet, may add. */
  offer: KaushalFunction[];
};

/** Monday: their own Kaushal score and colours, and what is left for them to do. */
export function weeklyMessage(input: WeeklyMail, appUrl: string) {
  const mine = `${base(appUrl)}/learn/kaushal`;
  const subject = `Your Kaushal score this week: ${input.score}`;
  const functions = (Object.keys(input.colours) as KaushalFunction[]);
  const rows = functions.map((fn) => `${FUNCTION_NAME[fn]}: ${colourWord(input.colours[fn])} (${MARKS[input.colours[fn]]})${input.required.includes(fn) ? "" : " - not required for you"}`);
  const todo = [
    ...input.toFinish.map((item) => `Finish Kaushal ${FUNCTION_NAME[item.fn]}: ${base(appUrl)}/learn/courses/${item.courseId}`),
    ...input.retakeOn.map((item) => `Kaushal ${FUNCTION_NAME[item.fn]}: your next attempt opens on ${item.date}`),
    ...(input.offer.length ? [`${input.toFinish.length ? "Not started" : "Add at least one now"}: ${list(input.offer.map((fn) => `Kaushal ${FUNCTION_NAME[fn]}`))}. ${ONE_CLICK}`, ...addLinesText(appUrl, input.offer)] : []),
  ];
  const text = [
    `Dear ${input.name},`,
    "",
    `Your Kaushal score is ${input.score} out of 5.`,
    ...rows,
    "",
    input.target.met ? `Target met: ${input.target.text}. Well done.` : `Your target: ${input.target.text}.`,
    "",
    ...(todo.length ? ["Still to do:", ...todo, ""] : []),
    `Your Kaushal page: ${mine}`,
    "",
    "Regards,",
    "RDC Learning",
  ].join("\n");
  const chips = functions.map((fn) => `<td style="padding:6px 10px;border-radius:6px;background:${COLOUR_HEX[input.colours[fn]]};color:#fff;font-weight:700;text-align:center">${FUNCTION_NAME[fn]}<br/>${colourWord(input.colours[fn])}</td>`).join('<td style="width:6px"></td>');
  const todoHtml = todo.length
    ? `<p><strong>Still to do</strong></p><ul>${[
        ...input.toFinish.map((item) => `<li>Finish <a href="${base(appUrl)}/learn/courses/${item.courseId}">Kaushal ${FUNCTION_NAME[item.fn]}</a></li>`),
        ...input.retakeOn.map((item) => `<li>Kaushal ${FUNCTION_NAME[item.fn]}: your next attempt opens on ${item.date}</li>`),
        ...(input.offer.length ? [`<li>${input.toFinish.length ? "Not started" : "Add at least one now"}: ${escapeHtml(list(input.offer.map((fn) => `Kaushal ${FUNCTION_NAME[fn]}`)))}. ${ONE_CLICK}<br/>${addLinksHtml(appUrl, input.offer)}</li>`] : []),
      ].join("")}</ul>`
    : "";
  const html = `<p>Dear ${escapeHtml(input.name)},</p><p>Your Kaushal score is <strong>${input.score}</strong> out of 5.</p><table role="presentation" style="border-collapse:separate"><tr>${chips}</tr></table><p>${input.target.met ? `<strong>Target met</strong>: ${escapeHtml(input.target.text)}. Well done.` : `Your target: ${escapeHtml(input.target.text)}.`}</p>${todoHtml}<p><a href="${mine}">Your Kaushal page</a></p><p>Regards,<br/>RDC Learning</p>`;
  return { subject, text, html };
}

export type RetakeMail = { name: string; fn: KaushalFunction; courseId: string };

/** A new attempt has opened, 30 days after the last one. */
export function retakeMessage(input: RetakeMail, appUrl: string) {
  const course = `Kaushal ${FUNCTION_NAME[input.fn]}`;
  const link = `${base(appUrl)}/learn/courses/${input.courseId}/kaushal`;
  const subject = `Kaushal: a new attempt at ${course} is open`;
  const text = [`Dear ${input.name},`, "", `A new attempt at the ${course} test is open for you. Take it on your own whenever you are ready; it is proctored.`, "", `Open the test: ${link}`, "", "Regards,", "RDC Learning"].join("\n");
  const html = `<p>Dear ${escapeHtml(input.name)},</p><p>A new attempt at the <strong>${course}</strong> test is open for you. Take it on your own whenever you are ready; it is proctored.</p><p><a href="${link}">Open the test</a></p><p>Regards,<br/>RDC Learning</p>`;
  return { subject, text, html };
}
