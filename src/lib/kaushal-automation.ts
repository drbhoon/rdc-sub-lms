/**
 * The Kaushal automation (Dr Bhoon, 2027-01-01): from enrolment to Kaushal score with no human step but a Super
 * Admin's add or remove. Runs once a day from the worker (and from the Super Admin's "Run now"), only while switched on.
 *
 *  - e-mails each new member to choose one, two or all of the Kaushal courses; with nothing chosen a week later, puts
 *    them on the first course in their order in which they are not Green (the only automatic enrolment);
 *  - opens a new attempt 30 days after a test that was used up and not Green;
 *  - on Monday, e-mails every member not yet Green in everything their own score, colours and what is left (the only
 *    reminder: no daily ones).
 *
 * Not server-only: the worker imports it. Every e-mail is logged in KaushalMailLog, which is also what keeps the
 * Monday mail to one a week, even across a restart or a second run.
 */
import { Prisma } from "@prisma/client";
import { audit } from "@/lib/audit";
import { isSmtpConfigured, transport } from "@/lib/course-notifications";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { formatIstDate } from "@/lib/ist";
import { enrolledMessage, inviteMessage, retakeMessage, weeklyMessage } from "@/lib/kaushal-mail";
import { isIstMonday, istWeek, planFor, type FunctionEnrolment, type Plan } from "@/lib/kaushal-plan";
import { FUNCTIONS, FUNCTION_TYPE, functionOfType, type Colour, type KaushalFunction } from "@/lib/kaushal-scheme";
import { kaushalRoster, loadKaushalCompanies, type Member } from "@/lib/kaushal-standing";

/** Google stops a mailbox at about 2,000 a day; the rest of the Monday mail goes out the next day. */
const MAIL_CAP_PER_RUN = 1500;

export type KaushalCourses = Partial<Record<KaushalFunction, { id: string; title: string } | null>>;

/** The course that tests each function: the newest published, active course of that Kaushal type. */
export async function kaushalCourses(): Promise<KaushalCourses> {
  const rows = await db.course.findMany({
    where: { kaushalType: { in: FUNCTIONS.map((fn) => FUNCTION_TYPE[fn]) }, status: "PUBLISHED", isActive: true },
    select: { id: true, title: true, kaushalType: true },
    orderBy: { createdAt: "desc" },
  });
  return Object.fromEntries(FUNCTIONS.map((fn) => [fn, rows.find((row) => row.kaushalType === FUNCTION_TYPE[fn]) ?? null]));
}

/** Each person's Kaushal enrolments, one per function (the current course's, else the latest). */
export async function kaushalEnrolments(courses: KaushalCourses, employeeIds?: string[]) {
  const rows = await db.enrollment.findMany({
    where: {
      isTeacherPreview: false,
      course: { kaushalType: { in: FUNCTIONS.map((fn) => FUNCTION_TYPE[fn]) } },
      ...(employeeIds ? { employeeId: { in: employeeIds } } : {}),
    },
    select: {
      id: true, employeeId: true, courseId: true, kaushalAttemptsAllowed: true, enrolledAt: true,
      course: { select: { kaushalType: true } },
      kaushalAttempts: { select: { status: true, evalStatus: true, submittedAt: true, proctorStoppedAt: true, startedAt: true } },
    },
    orderBy: { enrolledAt: "desc" },
  });
  const byPerson = new Map<string, Partial<Record<KaushalFunction, FunctionEnrolment>>>();
  for (const row of rows) {
    const fn = functionOfType(row.course.kaushalType);
    if (!fn) continue;
    const mine = byPerson.get(row.employeeId) ?? {};
    const current = courses[fn]?.id;
    if (mine[fn] && !(row.courseId === current && mine[fn]!.courseId !== current)) continue;
    const ended = row.kaushalAttempts
      .filter((attempt) => attempt.status === "SUBMITTED")
      .map((attempt) => attempt.proctorStoppedAt ?? attempt.submittedAt ?? attempt.startedAt);
    mine[fn] = {
      enrollmentId: row.id,
      courseId: row.courseId,
      attemptsUsed: row.kaushalAttempts.length,
      attemptsAllowed: row.kaushalAttemptsAllowed,
      inProgress: row.kaushalAttempts.some((attempt) => attempt.status !== "SUBMITTED"),
      scoring: row.kaushalAttempts.some((attempt) => attempt.status === "SUBMITTED" && (attempt.evalStatus === "queued" || attempt.evalStatus === "running")),
      lastFinishedAt: ended.length ? new Date(Math.max(...ended.map((date) => date.getTime()))) : null,
    };
    byPerson.set(row.employeeId, mine);
  }
  return byPerson;
}

export type MemberPlan = { member: Member; plan: Plan; enrolments: Partial<Record<KaushalFunction, FunctionEnrolment>> };

export async function kaushalPlans(now = new Date(), only?: string): Promise<{ plans: MemberPlan[]; courses: KaushalCourses }> {
  const [{ members }, courses] = await Promise.all([kaushalRoster(now, only), kaushalCourses()]);
  const [enrolments, invites] = await Promise.all([
    kaushalEnrolments(courses, only ? [only] : undefined),
    db.kaushalMailLog.groupBy({ by: ["employeeId"], where: { kind: "INVITED", ...(only ? { employeeId: only } : {}) }, _min: { sentAt: true } }),
  ]);
  const invitedAt = new Map(invites.map((row) => [row.employeeId, row._min.sentAt]));
  const courseIds = Object.fromEntries(FUNCTIONS.map((fn) => [fn, courses[fn]?.id ?? null]));
  return {
    courses,
    plans: members.map((member) => {
      const mine = enrolments.get(member.employeeId) ?? {};
      const colours = Object.fromEntries(FUNCTIONS.map((fn) => [fn, member.functions[fn].colour])) as Record<KaushalFunction, Colour>;
      return { member, enrolments: mine, plan: planFor({
        order: member.order, colours, enrolments: mine, everEnrolled: Object.keys(mine).length > 0,
        invitedAt: invitedAt.get(member.employeeId) ?? null, courses: courseIds, now,
      }) };
    }),
  };
}

/** What a run would do today, for the Super Admin to see before switching on. */
export async function kaushalPreview(now = new Date()) {
  const { plans, courses } = await kaushalPlans(now);
  const count = (fn: KaushalFunction) => plans.filter((row) => row.plan.enrol === fn).length;
  const waiting = plans.filter((row) => row.plan.backstop && !row.plan.invite);
  return {
    members: plans.length,
    /** To be e-mailed to choose their course(s). */
    invite: plans.filter((row) => row.plan.invite).length,
    /** Invited, still choosing, and the course the LMS would choose for them (by function). */
    choosing: waiting.length,
    inviteBy: Object.fromEntries(FUNCTIONS.map((fn) => [fn, plans.filter((row) => row.plan.invite && row.plan.backstop?.fn === fn).length])) as Record<KaushalFunction, number>,
    choosingBy: Object.fromEntries(FUNCTIONS.map((fn) => [fn, waiting.filter((row) => row.plan.backstop?.fn === fn).length])) as Record<KaushalFunction, number>,
    /** The week is up with nothing chosen: the LMS enrols them today. */
    enrol: plans.filter((row) => row.plan.enrol).length,
    byFunction: Object.fromEntries(FUNCTIONS.map((fn) => [fn, count(fn)])) as Record<KaushalFunction, number>,
    /** Still to be Green in something: they get the Monday mail. */
    reminded: plans.filter((row) => row.plan.open.length).length,
    retakes: plans.reduce((sum, row) => sum + row.plan.retakes.length, 0),
    allGreen: plans.filter((row) => !row.plan.open.length).length,
    /** Open functions with no Kaushal course published: nobody can be put on them. */
    missingCourses: FUNCTIONS.filter((fn) => !courses[fn]),
    courses,
  };
}

async function sendMail(employeeId: string, to: string, kind: string, message: { subject: string; text: string; html: string }, extra: { week?: string; courseId?: string; at?: Date } = {}) {
  let status = "SENT";
  let error: string | null = null;
  if (!isSmtpConfigured()) status = "SKIPPED";
  else {
    try {
      await transport().sendMail({ from: env.SMTP_FROM, to, ...message });
    } catch (caught) {
      status = "FAILED";
      error = caught instanceof Error ? caught.message.slice(0, 300) : "failed";
      console.error(`[kaushal] could not e-mail ${to}:`, error);
    }
  }
  await db.kaushalMailLog.create({ data: { employeeId, kind, status, error, week: extra.week ?? null, courseId: extra.courseId ?? null, ...(extra.at ? { sentAt: extra.at } : {}) } });
  return status;
}

export type RunSummary = {
  ranAt: string;
  members: number;
  invited?: number;
  enrolled: number;
  retakes: number;
  weekly: number;
  mailsFailed: number;
  stoppedAtCap: boolean;
};

/**
 * One day's run. `force` runs it while switched off (never used by the schedule). Safe to run twice: the invitation
 * and the weekly mail are logged, the LMS enrols only someone never on a Kaushal course, and a retake opens only when
 * the attempts are used up.
 */
export async function runKaushalAutomation(options: { now?: Date; by?: string | null; force?: boolean } = {}): Promise<RunSummary | null> {
  const now = options.now ?? new Date();
  const settings = await db.kaushalSettings.findUnique({ where: { id: "default" } });
  if (!settings?.automationOn && !options.force) return null;

  const { plans, courses } = await kaushalPlans(now);
  const week = istWeek(now);
  const sentThisWeek = new Set((await db.kaushalMailLog.findMany({ where: { kind: "WEEKLY", week }, select: { employeeId: true } })).map((row) => row.employeeId));
  // Monday, or carrying on a Monday mail that stopped at the day's cap.
  const weeklyDay = isIstMonday(now) || sentThisWeek.size > 0;
  const summary: RunSummary = { ranAt: now.toISOString(), members: plans.length, invited: 0, enrolled: 0, retakes: 0, weekly: 0, mailsFailed: 0, stoppedAtCap: false };
  let mails = 0;
  // Logged at the run's time, so "a week after the invitation" counts from the run that sent it.
  const mail = async (employeeId: string, to: string, kind: string, message: Parameters<typeof sendMail>[3], extra: { week?: string; courseId?: string } = {}) => {
    mails += 1;
    if ((await sendMail(employeeId, to, kind, message, { ...extra, at: now })) === "FAILED") summary.mailsFailed += 1;
  };

  for (const { member, plan, enrolments } of plans) {
    if (mails >= MAIL_CAP_PER_RUN) { summary.stoppedAtCap = true; break; }
    const justEnrolled: { fn: KaushalFunction; courseId: string }[] = [];

    if (plan.invite) {
      await mail(member.employeeId, member.email, "INVITED", inviteMessage({
        name: member.name, offer: plan.offer,
        backstop: { fn: plan.backstop?.fn ?? null, date: plan.backstop ? formatIstDate(plan.backstop.on) : "" },
      }, env.APP_URL));
      summary.invited = (summary.invited ?? 0) + 1;
    }

    if (plan.enrol) {
      const course = courses[plan.enrol]!;
      try {
        const created = await db.enrollment.create({ data: { employeeId: member.employeeId, courseId: course.id } });
        summary.enrolled += 1;
        justEnrolled.push({ fn: plan.enrol, courseId: course.id });
        await audit(options.by ?? null, "KAUSHAL_AUTO_ENROLLED", "Enrollment", created.id, { employeeCode: member.code, course: course.title });
        await mail(member.employeeId, member.email, "ENROLLED", enrolledMessage({ name: member.name, enrolled: { fn: plan.enrol, courseId: course.id }, offer: plan.offer, chosenByLms: true }, env.APP_URL), { courseId: course.id });
      } catch (error) {
        // Already on that course (a teacher's preview, or a race with another run): nothing to do.
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) throw error;
      }
    }

    for (const retake of plan.retakes) {
      const enrolment = enrolments[retake.fn]!;
      // Only if nobody has changed it since it was read: a second run opens no second attempt.
      const opened = await db.enrollment.updateMany({
        where: { id: retake.enrollmentId, kaushalAttemptsAllowed: enrolment.attemptsAllowed },
        data: { kaushalAttemptsAllowed: enrolment.attemptsUsed + 1 },
      });
      if (!opened.count) continue;
      summary.retakes += 1;
      await audit(options.by ?? null, "KAUSHAL_RETAKE_OPENED", "Enrollment", retake.enrollmentId, { employeeCode: member.code, function: retake.fn });
      await mail(member.employeeId, member.email, "RETAKE", retakeMessage({ name: member.name, fn: retake.fn, courseId: enrolment.courseId }, env.APP_URL), { courseId: enrolment.courseId });
    }

    // Weekly until Green in everything required; not on the day of the invitation (that mail says it all).
    if (weeklyDay && plan.open.length && !plan.invite && !sentThisWeek.has(member.employeeId)) {
      const colours = Object.fromEntries(FUNCTIONS.map((fn) => [fn, member.functions[fn].colour])) as Record<KaushalFunction, Colour>;
      const opened = new Set(plan.retakes.map((retake) => retake.fn));
      const toFinish = [
        ...justEnrolled,
        ...plan.open.filter((fn) => enrolments[fn] && (!plan.retakeOn[fn] || opened.has(fn))).map((fn) => ({ fn, courseId: enrolments[fn]!.courseId })),
      ];
      await mail(member.employeeId, member.email, "WEEKLY", weeklyMessage({
        name: member.name, colours, required: member.placement.required, score: member.score, target: member.target,
        toFinish,
        retakeOn: (Object.entries(plan.retakeOn) as [KaushalFunction, Date][]).filter(([fn]) => !opened.has(fn)).map(([fn, date]) => ({ fn, date: formatIstDate(date) })),
        offer: plan.offer.filter((fn) => !justEnrolled.some((item) => item.fn === fn)),
      }, env.APP_URL), { week });
      summary.weekly += 1;
    }
  }

  const stored = summary as unknown as Prisma.InputJsonValue;
  if (settings) await db.kaushalSettings.update({ where: { id: "default" }, data: { lastRunAt: now, lastRunSummary: stored } });
  else await db.kaushalSettings.create({ data: { id: "default", companies: (await loadKaushalCompanies()).chosen, lastRunAt: now, lastRunSummary: stored } });
  await audit(options.by ?? null, "KAUSHAL_AUTOMATION_RAN", "KaushalSettings", "default", summary);
  return summary;
}
