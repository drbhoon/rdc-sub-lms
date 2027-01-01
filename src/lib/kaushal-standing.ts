// Not server-only: the worker runs the Kaushal automation from this too.
import { db } from "@/lib/db";
import { summarize } from "@/lib/kaushal-rules";
import { plantsInCharge, type PlantScope } from "@/lib/kaushal-team";
import {
  FUNCTIONS, averageScore, colourForPercent, functionOfType, kaushalScore, ownFunction, placePerson, targetFor,
  traineeBatchSizes, withOverride, firstFunction, functionOrder,
  type Category, type Colour, type KaushalFunction, type Placement, type SchemePerson, type Target,
} from "@/lib/kaushal-scheme";

/**
 * Who is in Kaushal and where each person stands, worked out from the employee master fields, the Super Admin's
 * add/remove list, the starting status file and every Kaushal test result. Nothing here is typed in by hand.
 */

export async function loadKaushalCompanies(): Promise<{ chosen: string[]; all: string[] }> {
  const [row, companies] = await Promise.all([
    db.kaushalSettings.findUnique({ where: { id: "default" } }),
    db.company.findMany({ select: { name: true }, orderBy: { name: "asc" } }),
  ]);
  const all = companies.map((company) => company.name);
  const saved = Array.isArray(row?.companies) ? (row!.companies as unknown[]).map(String) : null;
  // Until a Super Admin chooses: every company whose name starts with RDC ("RDC plants only").
  return { chosen: saved ?? all.filter((name) => /^rdc\b/i.test(name.trim())), all };
}

export type FunctionState = {
  colour: Colour;
  /** Where the colour comes from: a test result, the status file, or nothing yet (counts as Red). */
  source: "TEST" | "FILE" | "NONE";
  /** The final score when it came from a test. */
  percent: number | null;
  at: Date | null;
};

export type Member = {
  employeeId: string;
  name: string;
  code: string;
  email: string;
  designation: string;
  role: string | null;
  company: string;
  plantCode: string | null;
  location: string | null;
  rollType: string | null;
  dateOfJoining: Date | null;
  placement: Placement;
  category: Category;
  functions: Record<KaushalFunction, FunctionState>;
  score: number;
  target: Target;
  own: KaushalFunction | null;
  /** The order they take the courses in (Technical staff B, T, M; everyone else B, M, T; Sales trainees T). */
  order: KaushalFunction[];
  /** The next course in that order in which they are not Green; null when all required are Green. */
  first: KaushalFunction | null;
  override: { included: boolean; reason: string; changedAt: Date } | null;
};

export type Outsider = {
  employeeId: string;
  name: string;
  code: string;
  designation: string;
  role: string | null;
  company: string;
  plantCode: string | null;
  location: string | null;
  rollType: string | null;
  why: string;
  removed: boolean;
  /** Accounts or Head Office: cannot be added. */
  barred: boolean;
  joinsOn: Date | null;
};

const colourRank: Record<Colour, number> = { GREEN: 3, YELLOW: 2, RED: 1 };

/** The colour a finished Kaushal attempt gives, or null while it is still going (or was never scored). */
function attemptColour(attempt: { status: string; setAResult: unknown; evaluation: unknown; evalStatus: string | null }) {
  const summary = summarize({
    finished: attempt.status === "SUBMITTED",
    partA: attempt.setAResult as never,
    evaluation: attempt.evaluation as never,
    evalStatus: attempt.evalStatus,
  });
  if (summary.verdict === "not_qualified") return { colour: "RED" as Colour, percent: summary.setA ? Math.round(summary.setA.percent * 0.4 * 10) / 10 : 0 };
  if (summary.final !== null) return { colour: colourForPercent(summary.final), percent: summary.final };
  return null;
}

/**
 * Everyone's standing. `only` narrows it to one person (the learner's own page): everybody is still read, because
 * whether a trainee is a Cub depends on how many others joined the same day, but results are read for them alone.
 */
export async function kaushalRoster(now = new Date(), only?: string): Promise<{ members: Member[]; outsiders: Outsider[]; companies: string[] }> {
  const { chosen } = await loadKaushalCompanies();
  const [employees, overrides, baselines, attempts] = await Promise.all([
    db.employee.findMany({
      where: { status: "ACTIVE", archivedAt: null },
      select: {
        id: true, name: true, employeeCode: true, email: true, designation: true, masterRole: true, plantCode: true,
        rollType: true, dateOfJoining: true, locationPlant: true, company: { select: { name: true } },
      },
    }),
    db.kaushalOverride.findMany({ where: only ? { employeeId: only } : {} }),
    db.kaushalBaseline.findMany({ where: only ? { employeeId: only } : {} }),
    db.kaushalAttempt.findMany({
      where: { employeeId: only ?? { not: null }, status: "SUBMITTED", proctorStoppedAt: null },
      select: { employeeId: true, type: true, status: true, setAResult: true, evaluation: true, evalStatus: true, submittedAt: true, evaluatedAt: true, startedAt: true },
    }),
  ]);

  const people: SchemePerson[] = employees.map((employee) => ({
    id: employee.id, designation: employee.designation, masterRole: employee.masterRole, plantCode: employee.plantCode,
    rollType: employee.rollType, companyName: employee.company.name, dateOfJoining: employee.dateOfJoining, location: employee.locationPlant,
  }));
  const batchSizes = traineeBatchSizes(people);
  const overrideOf = new Map(overrides.map((row) => [row.employeeId, row]));

  // The best test result per person and function: a retake never takes a colour away.
  const tested = new Map<string, FunctionState>();
  for (const attempt of attempts) {
    const fn = functionOfType(attempt.type);
    if (!fn || !attempt.employeeId) continue;
    const result = attemptColour(attempt);
    if (!result) continue;
    const at = attempt.evaluatedAt ?? attempt.submittedAt ?? attempt.startedAt;
    const key = `${attempt.employeeId}:${fn}`;
    const seen = tested.get(key);
    if (!seen || result.percent > (seen.percent ?? -1)) tested.set(key, { colour: result.colour, source: "TEST", percent: result.percent, at });
  }
  const filed = new Map(baselines.map((row) => [`${row.employeeId}:${row.function}`, row]));

  const members: Member[] = [];
  const outsiders: Outsider[] = [];
  employees.forEach((employee, index) => {
    if (only && employee.id !== only) return;
    const override = overrideOf.get(employee.id);
    const placement = withOverride(placePerson(people[index], { companies: chosen, batchSizes, now, override }), override);
    const base = {
      employeeId: employee.id, name: employee.name, code: employee.employeeCode, designation: employee.designation,
      role: employee.masterRole, company: employee.company.name, plantCode: employee.plantCode, location: employee.locationPlant, rollType: employee.rollType,
    };
    if (!placement.inScheme) {
      const removed = Boolean(override && !override.included);
      if (placement.nearMiss || removed || placement.joinsOn) outsiders.push({ ...base, why: placement.why, removed, barred: Boolean(placement.barred), joinsOn: placement.joinsOn });
      return;
    }
    const functions = Object.fromEntries(FUNCTIONS.map((fn) => {
      const test = tested.get(`${employee.id}:${fn}`);
      const file = filed.get(`${employee.id}:${fn}`);
      // A test taken after the file was uploaded replaces the file's colour.
      if (test && (!file || (test.at && test.at > file.uploadedAt))) return [fn, test];
      if (file) return [fn, { colour: file.colour as Colour, source: "FILE", percent: null, at: file.uploadedAt } satisfies FunctionState];
      return [fn, { colour: "RED", source: "NONE", percent: null, at: null } satisfies FunctionState];
    })) as Record<KaushalFunction, FunctionState>;
    const colours = Object.fromEntries(FUNCTIONS.map((fn) => [fn, functions[fn].colour])) as Record<KaushalFunction, Colour>;
    const own = ownFunction(people[index]);
    members.push({
      ...base,
      email: employee.email,
      dateOfJoining: employee.dateOfJoining,
      placement,
      category: placement.category ?? "ADDED",
      functions,
      score: kaushalScore(colours),
      target: targetFor(placement, colours, employee.dateOfJoining),
      own,
      order: functionOrder(own, placement.required),
      first: firstFunction(colours, functionOrder(own, placement.required)),
      override: override ? { included: override.included, reason: override.reason, changedAt: override.changedAt } : null,
    });
  });
  members.sort((a, b) => (a.location ?? "").localeCompare(b.location ?? "") || a.name.localeCompare(b.name));
  outsiders.sort((a, b) => Number(b.removed) - Number(a.removed) || a.why.localeCompare(b.why) || a.name.localeCompare(b.name));
  return { members, outsiders, companies: chosen };
}

export type PlantRow = {
  key: string;
  plantCode: string | null;
  plant: string;
  people: number;
  index: number;
  counts: Record<KaushalFunction, Record<Colour, number>>;
  /** The members counted in this plant (for the "my plants" page). */
  memberIds: string[];
};

/**
 * A plant is its ZingHR plant code, named by its commonest location. Third-party staff have no code: they join the
 * coded plant with the same location name, or form a row of their own location.
 */
/** Plant and company Kaushal index. Sales trainees are in Kaushal for their absorption target only, not in the index. */
export function plantIndex(everyone: Member[]): { plants: PlantRow[]; overall: number | null } {
  const members = everyone.filter((member) => !member.placement.salesTrainee);
  const clean = (value: string | null) => (value ?? "Unknown").trim().toLowerCase();
  const codedName = new Map<string, Map<string, number>>();
  for (const member of members) {
    if (!member.plantCode) continue;
    const names = codedName.get(member.plantCode) ?? new Map<string, number>();
    if (member.location) names.set(member.location, (names.get(member.location) ?? 0) + 1);
    codedName.set(member.plantCode, names);
  }
  const nameOf = new Map([...codedName.entries()].map(([code, names]) => [code, [...names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? code]));
  // ZingHR and Truein spell some plants differently (AP-Vijaywada / AP-Vijayawada): match letters only, then allow
  // two letters' difference when exactly one coded plant is that close.
  const key = (value: string | null) => clean(value).replace(/[^a-z0-9]/g, "");
  const codeByName = new Map([...nameOf.entries()].map(([code, name]) => [key(name), code]));
  const codeFor = (location: string | null) => {
    const wanted = key(location);
    if (!wanted) return undefined;
    const exact = codeByName.get(wanted);
    if (exact) return exact;
    if (wanted.length < 6) return undefined;
    const near = [...codeByName.entries()].filter(([name]) => Math.abs(name.length - wanted.length) <= 2 && editDistance(name, wanted) <= 2);
    return near.length === 1 ? near[0][1] : undefined;
  };
  const groups = new Map<string, Member[]>();
  for (const member of members) {
    const code = member.plantCode ?? codeFor(member.location);
    const groupKey = code ? `code:${code}` : `loc:${clean(member.location)}`;
    groups.set(groupKey, [...(groups.get(groupKey) ?? []), member]);
  }
  const plants = [...groups.entries()].map(([key, group]) => {
    const code = key.startsWith("code:") ? key.slice(5) : null;
    const counts = Object.fromEntries(FUNCTIONS.map((fn) => [fn, { GREEN: 0, YELLOW: 0, RED: 0 }])) as PlantRow["counts"];
    for (const member of group) for (const fn of FUNCTIONS) counts[fn][member.functions[fn].colour] += 1;
    return {
      key, plantCode: code, plant: code ? nameOf.get(code) ?? code : group[0].location ?? "Unknown",
      people: group.length, index: averageScore(group.map((member) => member.score)) ?? 0, counts,
      memberIds: group.map((member) => member.employeeId),
    };
  }).sort((a, b) => a.plant.localeCompare(b.plant));
  return { plants, overall: averageScore(members.map((member) => member.score)) };
}

function editDistance(a: string, b: string) {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = current;
  }
  return previous[b.length];
}

/**
 * The plants a signed-in employee may see on the Kaushal "my plants" page: as the plant's PM, the PM's RM, or the
 * Business Head (RM of RM). Reads only the people two reporting levels below them.
 */
export async function kaushalTeamScope(viewerCode: string | null | undefined): Promise<PlantScope> {
  const me = String(viewerCode ?? "").trim();
  if (!me) return new Map();
  const active = { status: "ACTIVE" as const, archivedAt: null };
  const pick = { employeeCode: true, masterRole: true, plantCode: true, reportingManagerCode: true } as const;
  const [self, direct] = await Promise.all([
    db.employee.findMany({ where: { ...active, employeeCode: { equals: me, mode: "insensitive" } }, select: pick }),
    db.employee.findMany({ where: { ...active, reportingManagerCode: { equals: me, mode: "insensitive" } }, select: pick }),
  ]);
  const second = direct.length
    ? await db.employee.findMany({ where: { ...active, reportingManagerCode: { in: direct.map((row) => row.employeeCode), mode: "insensitive" } }, select: pick })
    : [];
  return plantsInCharge(me, [...self, ...direct, ...second].map((row) => ({
    code: row.employeeCode, role: row.masterRole, plantCode: row.plantCode, managerCode: row.reportingManagerCode,
  })));
}

export { colourRank };
