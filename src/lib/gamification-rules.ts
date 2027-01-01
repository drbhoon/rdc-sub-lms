/**
 * Points, badges and levels: the rules only, no database (so they can be tested and shown on the settings page).
 *
 * Taken from the old Deeksha portal (Dr Bhoon's "Deeksha Gamification Details", locked 2027-01-01):
 *  - points per action, editable by a Super Admin; past learning counts;
 *  - badge families with eight tiers each (Newbie ... Grandmaster) at 1, 2, 4 ... 128 (sign-ins 4 ... 512);
 *  - a level goes up every N points, every N completed courses or every N badges, whichever is furthest;
 *  - a leaderboard every RDC employee can see, ranked by points, level, badges, courses or certificates.
 * LMS points are kept apart from Prerna Stars.
 *
 * Deeksha-II has no assignments and no discussion forum, so those points and badges are not offered. Sign-ins are
 * counted as days on which the person opened Deeksha-II, from the day this went live (there is no older record).
 */

/** What a person has done: every figure is computed from their learning history. */
export type LearnerCounts = {
  lessons: number;
  courses: number;
  certificates: number;
  /** Tests (module quizzes and finals) passed, each test counted once however often it was retaken. */
  testsPassed: number;
  /** Tests with a best score of 90% or more. */
  perfectTests: number;
  /** Feedback forms (surveys) answered. */
  surveys: number;
  /** Live classes (ILT) attended. */
  liveClasses: number;
  /** Questions asked to a teacher on a course. */
  questions: number;
  /** Days on which they opened Deeksha-II. */
  activeDays: number;
};

export const EMPTY_COUNTS: LearnerCounts = { lessons: 0, courses: 0, certificates: 0, testsPassed: 0, perfectTests: 0, surveys: 0, liveClasses: 0, questions: 0, activeDays: 0 };

export type PointRule = { on: boolean; points: number };
export type PointKey = "activeDay" | "lesson" | "course" | "certificate" | "test" | "survey" | "liveClass" | "question";
export type BadgeFamilyKey = "activity" | "learning" | "test" | "perfection" | "survey" | "certificate";
export type LevelRule = { on: boolean; every: number };
export type RankKey = "points" | "level" | "badges" | "courses" | "certificates";

export type GamificationConfig = {
  enabled: boolean;
  points: Record<PointKey, PointRule>;
  badges: Record<BadgeFamilyKey, boolean>;
  levels: { points: LevelRule; courses: LevelRule; badges: LevelRule };
  leaderboard: Record<RankKey, boolean>;
};

/** Which count each point rule multiplies. */
export const POINT_RULES: { key: PointKey; count: keyof LearnerCounts; label: string }[] = [
  { key: "lesson", count: "lessons", label: "Each lesson (unit) completed" },
  { key: "course", count: "courses", label: "Each course completed" },
  { key: "certificate", count: "certificates", label: "Each certificate earned" },
  { key: "test", count: "testsPassed", label: "Each test passed" },
  { key: "liveClass", count: "liveClasses", label: "Each live class (ILT) attended" },
  { key: "survey", count: "surveys", label: "Each feedback form answered" },
  { key: "question", count: "questions", label: "Each question asked to a teacher" },
  { key: "activeDay", count: "activeDays", label: "Each day Deeksha-II is opened" },
];

export const TIER_NAMES = ["Newbie", "Grower", "Adventurer", "Explorer", "Star", "Superstar", "Master", "Grandmaster"] as const;
const DOUBLING = [1, 2, 4, 8, 16, 32, 64, 128];

export const BADGE_FAMILIES: { key: BadgeFamilyKey; count: keyof LearnerCounts; title: string; unit: [string, string]; steps: number[]; colour: string }[] = [
  { key: "activity", count: "activeDays", title: "Activity", unit: ["day active", "days active"], steps: [4, 8, 16, 32, 64, 128, 256, 512], colour: "#1d6fd1" },
  { key: "learning", count: "courses", title: "Learning", unit: ["completed course", "completed courses"], steps: DOUBLING, colour: "#d9480f" },
  { key: "test", count: "testsPassed", title: "Test", unit: ["passed test", "passed tests"], steps: [2, 4, 8, 16, 32, 64, 128, 256], colour: "#0f766e" },
  { key: "perfection", count: "perfectTests", title: "Perfectionism", unit: ["test at 90% or more", "tests at 90% or more"], steps: DOUBLING, colour: "#7048e8" },
  { key: "survey", count: "surveys", title: "Survey", unit: ["feedback form", "feedback forms"], steps: DOUBLING, colour: "#c2255c" },
  { key: "certificate", count: "certificates", title: "Certification", unit: ["certificate", "certificates"], steps: DOUBLING, colour: "#b08900" },
];

export const RANKS: { key: RankKey; label: string }[] = [
  { key: "points", label: "Points" },
  { key: "level", label: "Level" },
  { key: "badges", label: "Badges" },
  { key: "courses", label: "Courses completed" },
  { key: "certificates", label: "Certificates" },
];

/** The old Deeksha settings: login points off; unit 25, course 150, certificate 150, test 1. */
export const DEFAULT_CONFIG: GamificationConfig = {
  enabled: true,
  points: {
    activeDay: { on: false, points: 25 },
    lesson: { on: true, points: 25 },
    course: { on: true, points: 150 },
    certificate: { on: true, points: 150 },
    test: { on: true, points: 1 },
    liveClass: { on: false, points: 1 },
    survey: { on: false, points: 25 },
    question: { on: false, points: 25 },
  },
  badges: { activity: true, learning: true, test: true, perfection: true, survey: true, certificate: true },
  levels: { points: { on: true, every: 3000 }, courses: { on: true, every: 5 }, badges: { on: true, every: 5 } },
  leaderboard: { points: true, level: true, badges: true, courses: true, certificates: true },
};

const wholeNumber = (value: unknown, fallback: number, max: number) => {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(0, Math.round(number))) : fallback;
};

/** A stored (or posted) configuration, with anything missing or out of range taken from the defaults. */
export function normaliseConfig(raw: unknown): GamificationConfig {
  const input = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof GamificationConfig, unknown>>;
  const section = (value: unknown) => (value && typeof value === "object" ? value as Record<string, unknown> : {});
  const rule = (value: unknown) => section(value) as { on?: unknown; points?: unknown; every?: unknown };
  const points = section(input.points);
  const badges = section(input.badges);
  const levels = section(input.levels);
  const board = section(input.leaderboard);
  const config: GamificationConfig = structuredClone(DEFAULT_CONFIG);
  config.enabled = typeof input.enabled === "boolean" ? input.enabled : DEFAULT_CONFIG.enabled;
  for (const { key } of POINT_RULES) {
    const given = rule(points[key]);
    config.points[key] = {
      on: typeof given.on === "boolean" ? given.on : DEFAULT_CONFIG.points[key].on,
      points: wholeNumber(given.points, DEFAULT_CONFIG.points[key].points, 100000),
    };
  }
  for (const { key } of BADGE_FAMILIES) config.badges[key] = typeof badges[key] === "boolean" ? badges[key] as boolean : DEFAULT_CONFIG.badges[key];
  for (const key of ["points", "courses", "badges"] as const) {
    const given = rule(levels[key]);
    config.levels[key] = {
      on: typeof given.on === "boolean" ? given.on : DEFAULT_CONFIG.levels[key].on,
      // Never 0: "a level every 0 points" would divide by zero.
      every: Math.max(1, wholeNumber(given.every, DEFAULT_CONFIG.levels[key].every, 1000000)),
    };
  }
  for (const { key } of RANKS) config.leaderboard[key] = typeof board[key] === "boolean" ? board[key] as boolean : DEFAULT_CONFIG.leaderboard[key];
  return config;
}

export type EarnedBadge = { key: string; family: BadgeFamilyKey; familyTitle: string; tier: number; name: string; needs: number; unit: string; colour: string };

/** A badge's key, stable across setting changes: "learning-3" is the third Learning badge. */
export const badgeKey = (family: BadgeFamilyKey, tier: number) => `${family}-${tier}`;

function badgeAt(family: (typeof BADGE_FAMILIES)[number], index: number): EarnedBadge {
  const needs = family.steps[index];
  return {
    key: badgeKey(family.key, index + 1),
    family: family.key,
    familyTitle: family.title,
    tier: index + 1,
    name: `${family.title} ${TIER_NAMES[index]}`,
    needs,
    unit: needs === 1 ? family.unit[0] : family.unit[1],
    colour: family.colour,
  };
}

export type BadgeProgress = { family: (typeof BADGE_FAMILIES)[number]; have: number; earned: EarnedBadge[]; next: EarnedBadge | null };

/** For each badge family that is switched on: what is earned and what is next. */
export function badgeProgress(counts: LearnerCounts, config: GamificationConfig): BadgeProgress[] {
  return BADGE_FAMILIES.filter((family) => config.badges[family.key]).map((family) => {
    const have = counts[family.count];
    const reached = family.steps.filter((step) => have >= step).length;
    return {
      family,
      have,
      earned: family.steps.slice(0, reached).map((_, index) => badgeAt(family, index)),
      next: reached < family.steps.length ? badgeAt(family, reached) : null,
    };
  });
}

export type PointLine = { key: PointKey; label: string; count: number; each: number; points: number };

export function pointLines(counts: LearnerCounts, config: GamificationConfig): PointLine[] {
  return POINT_RULES.filter((rule) => config.points[rule.key].on).map((rule) => {
    const each = config.points[rule.key].points;
    const count = counts[rule.count];
    return { key: rule.key, label: rule.label, count, each, points: count * each };
  });
}

export type LevelInfo = { level: number; /** What to do for the next level, one line per rule that is on. */ next: string[] };

/** Level 1 to start; each rule that is on can raise it, and the furthest one counts. */
export function levelFor(points: number, courses: number, badges: number, config: GamificationConfig): LevelInfo {
  const rules = [
    { rule: config.levels.points, have: points, unit: "points" },
    { rule: config.levels.courses, have: courses, unit: "completed courses" },
    { rule: config.levels.badges, have: badges, unit: "badges" },
  ].filter((item) => item.rule.on);
  const level = 1 + Math.max(0, ...rules.map((item) => Math.floor(item.have / item.rule.every)));
  const next = rules.map((item) => {
    const target = level * item.rule.every;
    const more = target - item.have;
    const unit = more === 1 ? item.unit.replace(/s$/, "") : item.unit;
    return `${more.toLocaleString("en-IN")} more ${unit} (at ${target.toLocaleString("en-IN")})`;
  });
  return { level, next };
}

export type Standing = { points: number; level: number; badges: number; badgeKeys: string[]; courses: number; certificates: number };

/** Everything the leaderboard and a person's own page show, from their counts. */
export function standingFor(counts: LearnerCounts, config: GamificationConfig): Standing {
  const points = pointLines(counts, config).reduce((sum, line) => sum + line.points, 0);
  const badgeKeys = badgeProgress(counts, config).flatMap((family) => family.earned.map((badge) => badge.key));
  return {
    points,
    level: levelFor(points, counts.courses, badgeKeys.length, config).level,
    badges: badgeKeys.length,
    badgeKeys,
    courses: counts.courses,
    certificates: counts.certificates,
  };
}

/** Every badge by key, for naming the ones in a congratulations message. */
export function badgeByKey(key: string): EarnedBadge | null {
  const [familyKey, tierText] = key.split("-");
  const family = BADGE_FAMILIES.find((item) => item.key === familyKey);
  const tier = Number(tierText);
  if (!family || !Number.isInteger(tier) || tier < 1 || tier > family.steps.length) return null;
  return badgeAt(family, tier - 1);
}

/**
 * Places with ties sharing one (1, 2, 2, 3), highest value first; ties then go by name. The next score after a tie is
 * the next place, not a skipped one, so the podium's 1st, 2nd and 3rd are the same places as in the table
 * (Dr Bhoon, 2027-01-01: the podium must never show "2" twice).
 */
export function rankRows<T extends { name: string }>(rows: T[], value: (row: T) => number): (T & { rank: number; value: number })[] {
  const sorted = rows.map((row) => ({ ...row, value: value(row) }))
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  let rank = 0;
  return sorted.map((row, index) => {
    if (index === 0 || row.value !== sorted[index - 1].value) rank += 1;
    return { ...row, rank };
  });
}

export type PodiumPlace<T> = { rank: number; value: number; first: T; others: number };

/** The top three places for the podium: one block per place, with how many more people share it. */
export function podiumPlaces<T extends { rank: number; value: number }>(ranked: T[]): PodiumPlace<T>[] {
  const places: PodiumPlace<T>[] = [];
  for (const row of ranked) {
    if (row.rank > 3) break;
    const place = places.find((item) => item.rank === row.rank);
    if (place) place.others += 1;
    else places.push({ rank: row.rank, value: row.value, first: row, others: 0 });
  }
  return places;
}
