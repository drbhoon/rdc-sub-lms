import "server-only";
import { Prisma } from "@prisma/client";
import { getCertificateRecord } from "@/lib/certificate-record";
import { db } from "@/lib/db";
import { IST_TIME_ZONE } from "@/lib/ist";
import {
  EMPTY_COUNTS, normaliseConfig, rankRows, standingFor,
  type GamificationConfig, type LearnerCounts, type RankKey, type Standing,
} from "@/lib/gamification-rules";

/**
 * Points, badges, levels and the leaderboard, worked out from each person's learning history every time
 * (so a change of settings applies to past learning too, as the old Deeksha did). Teachers' test enrolments
 * and their attempts never count.
 */

export async function loadGamificationConfig(): Promise<GamificationConfig> {
  const row = await db.gamificationSettings.findUnique({ where: { id: "default" } });
  return normaliseConfig(row?.config);
}

// ---------- days active ----------

const istDay = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: IST_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
const recordedToday = new Map<string, string>();

/** Notes that the person opened Deeksha-II today (India time). Once a day per person per server; never fails a page. */
export async function recordActiveDay(employeeId: string, now = new Date()) {
  const day = istDay(now);
  if (recordedToday.get(employeeId) === day) return;
  recordedToday.set(employeeId, day);
  if (recordedToday.size > 20000) recordedToday.clear();
  try {
    await db.learnerActiveDay.createMany({ data: [{ employeeId, day: new Date(`${day}T00:00:00.000Z`) }], skipDuplicates: true });
  } catch (error) {
    recordedToday.delete(employeeId);
    console.error("[gamification] could not record the day", error);
  }
}

// ---------- certificates ----------

/** A completed course not yet earned is looked at again after this long. */
const RECHECK_MS = 6 * 60 * 60 * 1000;

/**
 * Checks completed courses whose certificate has not been counted yet, and keeps the answer. One person's (their own
 * page) or, for the leaderboard, a batch of everyone's in the background. Returns how many were checked.
 */
export async function checkCertificates(employeeId?: string, limit = 50): Promise<number> {
  const person = employeeId ? Prisma.sql`AND e."employeeId" = ${employeeId}` : Prisma.empty;
  const candidates = await db.$queryRaw<{ id: string; employeeId: string; courseId: string }[]>`
    SELECT e."id", e."employeeId", e."courseId"
    FROM "Enrollment" e
    JOIN "Course" c ON c."id" = e."courseId"
    LEFT JOIN "CertificateAward" a ON a."enrollmentId" = e."id"
    WHERE e."completedAt" IS NOT NULL AND e."isTeacherPreview" = false AND c."status" = 'PUBLISHED' ${person}
      AND (a."enrollmentId" IS NULL OR (a."earned" = false AND a."checkedAt" < ${new Date(Date.now() - RECHECK_MS)}))
    ORDER BY a."checkedAt" ASC NULLS FIRST
    LIMIT ${limit}`;
  for (const row of candidates) {
    let earned = false;
    try {
      earned = Boolean(await getCertificateRecord(row.employeeId, row.courseId));
    } catch (error) {
      console.error("[gamification] certificate check failed", row.id, error);
    }
    await db.certificateAward.upsert({
      where: { enrollmentId: row.id },
      create: { enrollmentId: row.id, employeeId: row.employeeId, courseId: row.courseId, earned, checkedAt: new Date() },
      // Once earned it stays earned.
      update: earned ? { earned: true, checkedAt: new Date() } : { checkedAt: new Date() },
    });
  }
  return candidates.length;
}

// ---------- counts ----------

type CountRow = { employeeId: string; n: bigint | number };

/** What each person has done; one person's, or everyone's for the leaderboard. */
export async function learnerCounts(employeeId?: string): Promise<Map<string, LearnerCounts>> {
  const onlyE = employeeId ? Prisma.sql`AND e."employeeId" = ${employeeId}` : Prisma.empty;
  const only = employeeId ? Prisma.sql`WHERE "employeeId" = ${employeeId}` : Prisma.empty;
  const [lessons, courses, tests, surveys, live, questions, certificates, days] = await Promise.all([
    db.$queryRaw<CountRow[]>`SELECT e."employeeId", COUNT(*) AS n FROM "LessonProgress" p JOIN "Enrollment" e ON e."id" = p."enrollmentId"
      WHERE p."completedAt" IS NOT NULL AND e."isTeacherPreview" = false ${onlyE} GROUP BY e."employeeId"`,
    db.$queryRaw<CountRow[]>`SELECT e."employeeId", COUNT(*) AS n FROM "Enrollment" e
      WHERE e."completedAt" IS NOT NULL AND e."isTeacherPreview" = false ${onlyE} GROUP BY e."employeeId"`,
    db.$queryRaw<{ employeeId: string; passed: bigint | number; perfect: bigint | number }[]>`
      SELECT a."employeeId",
        COUNT(DISTINCT a."assessmentId") FILTER (WHERE a."passed") AS passed,
        COUNT(DISTINCT a."assessmentId") FILTER (WHERE a."scorePercent" >= 90) AS perfect
      FROM "AssessmentAttempt" a LEFT JOIN "Enrollment" e ON e."id" = a."enrollmentId"
      WHERE a."status" = 'SUBMITTED' AND (e."id" IS NULL OR e."isTeacherPreview" = false)
        ${employeeId ? Prisma.sql`AND a."employeeId" = ${employeeId}` : Prisma.empty}
      GROUP BY a."employeeId"`,
    db.$queryRaw<CountRow[]>`SELECT "employeeId", COUNT(*) AS n FROM "FeedbackResponse" ${only} GROUP BY "employeeId"`,
    db.$queryRaw<CountRow[]>`SELECT e."employeeId", COUNT(*) AS n FROM "IltAttendance" t JOIN "Enrollment" e ON e."id" = t."enrollmentId"
      WHERE t."status" = 'PRESENT' AND e."isTeacherPreview" = false ${onlyE} GROUP BY e."employeeId"`,
    db.$queryRaw<CountRow[]>`SELECT "employeeId", COUNT(*) AS n FROM "CourseQuestion" ${only} GROUP BY "employeeId"`,
    db.$queryRaw<CountRow[]>`SELECT "employeeId", COUNT(*) AS n FROM "CertificateAward" WHERE "earned" = true
      ${employeeId ? Prisma.sql`AND "employeeId" = ${employeeId}` : Prisma.empty} GROUP BY "employeeId"`,
    db.$queryRaw<CountRow[]>`SELECT "employeeId", COUNT(*) AS n FROM "LearnerActiveDay" ${only} GROUP BY "employeeId"`,
  ]);
  const result = new Map<string, LearnerCounts>();
  const add = (id: string, key: keyof LearnerCounts, value: bigint | number) => {
    const counts = result.get(id) ?? { ...EMPTY_COUNTS };
    counts[key] = Number(value);
    result.set(id, counts);
  };
  for (const row of lessons) add(row.employeeId, "lessons", row.n);
  for (const row of courses) add(row.employeeId, "courses", row.n);
  for (const row of tests) { add(row.employeeId, "testsPassed", row.passed); add(row.employeeId, "perfectTests", row.perfect); }
  for (const row of surveys) add(row.employeeId, "surveys", row.n);
  for (const row of live) add(row.employeeId, "liveClasses", row.n);
  for (const row of questions) add(row.employeeId, "questions", row.n);
  for (const row of certificates) add(row.employeeId, "certificates", row.n);
  for (const row of days) add(row.employeeId, "activeDays", row.n);
  return result;
}

/** One person's counts and standing; their own unchecked certificates are checked first. */
export async function myAchievements(employeeId: string, options: { checkCertificates?: boolean } = {}) {
  if (options.checkCertificates !== false) await checkCertificates(employeeId, 20);
  const [config, counts] = await Promise.all([loadGamificationConfig(), learnerCounts(employeeId)]);
  const mine = counts.get(employeeId) ?? { ...EMPTY_COUNTS };
  return { config, counts: mine, standing: standingFor(mine, config) };
}

// ---------- leaderboard ----------

export type BoardRow = Standing & { employeeId: string; name: string; code: string; designation: string; company: string; location: string | null };

/**
 * Only people who came from the Employee Master are on the board (Dr Bhoon, 2027-01-01). Accounts made by a roster
 * upload (interns, trainees, outsiders) often have no real name, only one made from their e-mail, so they keep their
 * points on their own page but are left off the board.
 */
const ON_BOARD = { status: "ACTIVE", archivedAt: null, source: "MASTER" } as const;
const BOARD_PERSON = { id: true, name: true, employeeCode: true, designation: true, locationPlant: true, company: { select: { name: true } } } as const;

let cached: { at: number; rows: BoardRow[]; configKey: string } | null = null;
const CACHE_MS = 5 * 60 * 1000;

/** Every active master employee with something to show, with their standing. Kept for five minutes. */
export async function boardRows(config: GamificationConfig): Promise<BoardRow[]> {
  const configKey = JSON.stringify(config);
  if (cached && cached.configKey === configKey && Date.now() - cached.at < CACHE_MS) return cached.rows;
  const counts = await learnerCounts();
  const people = await db.employee.findMany({
    where: { id: { in: [...counts.keys()] }, ...ON_BOARD },
    select: BOARD_PERSON,
  });
  const rows = people.map((person) => ({
    employeeId: person.id, name: person.name, code: person.employeeCode, designation: person.designation, company: person.company.name, location: person.locationPlant,
    ...standingFor(counts.get(person.id)!, config),
  })).filter((row) => row.points > 0 || row.badges > 0 || row.courses > 0);
  cached = { at: Date.now(), rows, configKey };
  return rows;
}

/**
 * The kept board with the viewer's own row brought up to date, so their place never disagrees with their own page
 * (the rest can be up to five minutes old).
 */
export async function boardRowsWithMe(config: GamificationConfig, employeeId: string | null | undefined, standing?: Standing): Promise<BoardRow[]> {
  const rows = await boardRows(config);
  if (!employeeId) return rows;
  const mine = standing ?? (await myAchievements(employeeId, { checkCertificates: false })).standing;
  const others = rows.filter((row) => row.employeeId !== employeeId);
  const existing = rows.find((row) => row.employeeId === employeeId);
  const person = existing ?? await db.employee.findFirst({
    where: { id: employeeId, ...ON_BOARD },
    select: BOARD_PERSON,
  }).then((found) => found && { employeeId: found.id, name: found.name, code: found.employeeCode, designation: found.designation, company: found.company.name, location: found.locationPlant });
  // Not a master employee: not on the board, and the board is shown as it is.
  if (!person) return rows;
  return [...others, { employeeId: person.employeeId, name: person.name, code: person.code, designation: person.designation, company: person.company, location: person.location, ...mine }];
}

const RANK_VALUE: Record<RankKey, (row: BoardRow) => number> = {
  points: (row) => row.points,
  level: (row) => row.level,
  badges: (row) => row.badges,
  courses: (row) => row.courses,
  certificates: (row) => row.certificates,
};

export function rankBoard(rows: BoardRow[], by: RankKey) {
  return rankRows(rows.filter((row) => RANK_VALUE[by](row) > 0), RANK_VALUE[by]);
}

/** Forget the kept leaderboard (after the settings change). */
export function clearBoardCache() {
  cached = null;
}

// ---------- congratulations ----------

export type Congrats = { first: boolean; pointsGained: number; points: number; level: number; levelUp: boolean; newBadges: string[]; badges: number };

/** What has changed since the person was last congratulated; null when nothing has. */
export async function pendingCongrats(employeeId: string, standing: Standing): Promise<Congrats | null> {
  const seen = await db.achievementSeen.findUnique({ where: { employeeId } });
  const seenBadges = new Set(Array.isArray(seen?.badgeKeys) ? (seen!.badgeKeys as string[]) : []);
  const newBadges = standing.badgeKeys.filter((key) => !seenBadges.has(key));
  const pointsGained = standing.points - (seen?.points ?? 0);
  const levelUp = standing.level > (seen?.level ?? 1);
  if (seen && pointsGained <= 0 && !newBadges.length && !levelUp) {
    // Fewer points than before (the settings were lowered): start counting from here, quietly.
    if (pointsGained < 0 || standing.level < seen.level) await markCongratsSeen(employeeId, standing);
    return null;
  }
  if (!seen && standing.points <= 0 && !standing.badges) return null;
  return { first: !seen, pointsGained, points: standing.points, level: standing.level, levelUp, newBadges, badges: standing.badges };
}

/** The person has seen their congratulations: remember where they stand now. */
export async function markCongratsSeen(employeeId: string, standing: Standing) {
  const data = { points: standing.points, level: standing.level, badgeKeys: standing.badgeKeys };
  await db.achievementSeen.upsert({ where: { employeeId }, create: { employeeId, ...data }, update: data });
}
