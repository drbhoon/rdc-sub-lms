/**
 * The Kaushal scheme's rules (Dr Bhoon's "Kaushal Model -2025" and his answers of 2027-01-01). No database here, so
 * every rule can be tested and shown to him exactly as applied.
 *
 * Who is in:
 *  - on-roll staff of an RDC company, at a plant (a ZingHR plant code), in an operational role: PM / Plant Head,
 *    Operations, Production, Logistics, Materials, Technical, PQI, BPO;
 *  - on-roll trainees in an operational or sales role (Sales trainees take Technical only);
 *  - third-party (TP) Batching Plant Operators, and TP trainees in an operational role (always Colts);
 *  - 30 days after joining;
 *  - plus or minus a Super Admin's add/remove, always with a reason.
 * Role comes from the master's Role field; when that is empty, from the designation.
 *
 * Cub: an on-roll trainee whose date of joining is shared by 3 or more on-roll trainees (a campus batch).
 * Colt: an on-roll trainee whose date of joining is shared by no more than 2, or any TP trainee.
 *
 * Colour per function from the final score (0.4 x Set A + 0.6 x Set B): Green 23 of 30 (76.7%) and above (5 marks),
 * Yellow 63% up to that (3), Red below (1). Green is 23 of 30 as on the slide and in HR's sheet (his answer 2027-01-01). Not taken = Red. Kaushal score = average of the three marks; a plant's index = the average
 * of its people's scores.
 */

export const FUNCTIONS = ["batching", "materials", "technical"] as const;
export type KaushalFunction = (typeof FUNCTIONS)[number];
export const FUNCTION_NAME: Record<KaushalFunction, string> = { batching: "Batching", materials: "Materials", technical: "Technical" };
/** The Kaushal course type (Course.kaushalType) each function is tested by. */
export const FUNCTION_TYPE: Record<KaushalFunction, "kaushal_batching" | "kaushal_mm" | "kaushal_tech"> = {
  batching: "kaushal_batching",
  materials: "kaushal_mm",
  technical: "kaushal_tech",
};
export const functionOfType = (type: string | null | undefined): KaushalFunction | null =>
  FUNCTIONS.find((key) => FUNCTION_TYPE[key] === type) ?? null;

export type Colour = "GREEN" | "YELLOW" | "RED";
export const COLOURS: Colour[] = ["GREEN", "YELLOW", "RED"];
export const MARKS: Record<Colour, number> = { GREEN: 5, YELLOW: 3, RED: 1 };
/** 23 of 30 = 76.67%: a shade under, so a final of exactly 23/30 is Green despite floating-point rounding. */
export const GREEN_FROM = 76.66;
export const YELLOW_FROM = 63;
export const SCORE_TARGET = 3.5;
export const JOIN_WAIT_DAYS = 30;
/** On-roll trainees sharing a date of joining: this many or more is a campus batch (Cubs). */
export const CUB_BATCH_SIZE = 3;

export function colourForPercent(percent: number): Colour {
  if (percent >= GREEN_FROM) return "GREEN";
  if (percent >= YELLOW_FROM) return "YELLOW";
  return "RED";
}

/** A colour as written in the status file: GREEN / G / Yellow ... Blank or anything else = null. */
export function parseColour(value: unknown): Colour | null {
  const text = String(value ?? "").trim().toUpperCase();
  if (text === "GREEN" || text === "G") return "GREEN";
  if (text === "YELLOW" || text === "Y" || text === "AMBER") return "YELLOW";
  if (text === "RED" || text === "R") return "RED";
  return null;
}

export const kaushalScore = (colours: Record<KaushalFunction, Colour>) =>
  Math.round((FUNCTIONS.reduce((sum, key) => sum + MARKS[colours[key]], 0) / FUNCTIONS.length) * 10) / 10;

export const averageScore = (scores: number[]) =>
  scores.length ? Math.round((scores.reduce((sum, score) => sum + score, 0) / scores.length) * 10) / 10 : null;

// ---------- roles ----------

const norm = (value: string | null | undefined) => String(value ?? "").toLowerCase().replace(/\s+/g, " ").trim();

const OPERATIONAL_WORDS = [
  /\bpm\b/, /plant head/, /plant manager/, /plant in-?charge/, /operation/, /production/, /logistic/, /material/, /technical/,
  /\bpqi\b/, /\bbpo\b/, /batching/, /\bqc\b/, /quality/, /\brmx\b/,
];
const SALES_WORDS = [/\bsales\b/];
const NOT_OPERATIONAL_WORDS = [/account/, /finan/, /\bhr\b/, /human resource/, /admin/, /\bit\b/, /credit/, /co-?ordination/];
const TRAINEE_WORDS = [/trainee/, /\bget\b/, /\bdet\b/, /apprentice/];
const BPO_WORDS = [/\bbpo\b/, /batching plant operator/];

const any = (text: string, words: RegExp[]) => words.some((word) => word.test(text));

/** The role used for Kaushal: the master's Role, or the designation when Role is empty. */
export const roleText = (person: { masterRole?: string | null; designation?: string | null }) => norm(person.masterRole) || norm(person.designation);

export const isTrainee = (designation: string | null | undefined) => any(norm(designation), TRAINEE_WORDS);

export function isOperational(person: { masterRole?: string | null; designation?: string | null }) {
  const role = roleText(person);
  return any(role, OPERATIONAL_WORDS) && !any(role, SALES_WORDS) && !any(role, NOT_OPERATIONAL_WORDS);
}

export const isSales = (person: { masterRole?: string | null; designation?: string | null }) =>
  any(roleText(person), SALES_WORDS) || any(norm(person.designation), SALES_WORDS);

export const isBatchingOperator = (person: { masterRole?: string | null; designation?: string | null }) =>
  any(norm(person.masterRole), BPO_WORDS) || any(norm(person.designation), BPO_WORDS);

/** The person's own function: BPO = Batching, Technical/PQI/QC = Technical, Materials = Materials. Shown, and sets the order. */
export function ownFunction(person: { masterRole?: string | null; designation?: string | null }): KaushalFunction | null {
  if (isBatchingOperator(person)) return "batching";
  const role = roleText(person);
  if (isSales(person)) return "technical";
  if (/technical|\bpqi\b|\bqc\b|quality/.test(role)) return "technical";
  if (/material|mining/.test(role)) return "materials";
  if (/batching/.test(role)) return "batching";
  return null;
}

/**
 * The order in which a person takes the three courses (Dr Bhoon, 2027-01-01): Technical staff (Technical, PQI, QC)
 * Batching, Technical, Materials; everyone else (Operations, PM, Plant Head, Logistics, BPO, trainees) Batching,
 * Materials, Technical. Sales trainees take Technical only.
 */
export function functionOrder(own: KaushalFunction | null, required: KaushalFunction[]): KaushalFunction[] {
  const order: KaushalFunction[] = own === "technical" ? ["batching", "technical", "materials"] : ["batching", "materials", "technical"];
  return order.filter((fn) => required.includes(fn));
}

// ---------- who is in ----------

const ACCOUNTS_WORDS = [/account/, /\bfinance\b/, /\bfinanace\b/, /\baam\b/, /\bcfo\b/];

/** Accounts staff and anyone at Head Office are never in Kaushal. */
export function barredWhy(person: { masterRole?: string | null; designation?: string | null; location?: string | null }): string | null {
  if (any(`${norm(person.masterRole)} ${norm(person.designation)}`, ACCOUNTS_WORDS)) return "Accounts: always excluded";
  if (/^head office\b/.test(norm(person.location)) || norm(person.location) === "ho") return "Head Office: always excluded";
  return null;
}

export type Category = "STAFF" | "STAFF_TP" | "CUB" | "COLT" | "COLT_TP" | "ADDED";
export const CATEGORY_NAME: Record<Category, string> = {
  STAFF: "Plant staff",
  STAFF_TP: "Batching Plant Operator (TP)",
  CUB: "Cub",
  COLT: "Colt",
  COLT_TP: "Colt (TP)",
  ADDED: "Added by Super Admin",
};

export type SchemePerson = {
  id: string;
  designation: string;
  masterRole: string | null;
  plantCode: string | null;
  rollType: string | null;
  companyName: string;
  dateOfJoining: Date | null;
  /** Work location, used for third-party staff (Truein has no company): ROBO-/ULT- sites are sister companies. */
  location?: string | null;
};

/** A Truein location of a sister company (Robo Silicon, Ultrafine), not an RDC plant. */
export const isSisterCompanySite = (location: string | null | undefined) => /^\s*(robo|ult)\b/i.test(String(location ?? ""));

export type Placement = {
  inScheme: boolean;
  /** Accounts or Head Office: always out, whatever a Super Admin chooses (Dr Bhoon, 2027-01-01). */
  barred?: boolean;
  category: Category | null;
  salesTrainee: boolean;
  /** Functions they must turn Green in: all three, or Technical only for a Sales trainee. */
  required: KaushalFunction[];
  /** Why they are in or out, in plain words. */
  why: string;
  /** Close to the rules but left out: shown to the Super Admin to check. */
  nearMiss: boolean;
  /** Set when they will come in once 30 days from joining have passed. */
  joinsOn: Date | null;
};

const DAY = 24 * 60 * 60 * 1000;
const dayKey = (date: Date) => date.toISOString().slice(0, 10);

/** On-roll trainees per date of joining, for telling Cubs from Colts. */
export function traineeBatchSizes(people: SchemePerson[]): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const person of people) {
    if (person.rollType !== "onroll" || !person.dateOfJoining || !isTrainee(person.designation)) continue;
    const key = dayKey(person.dateOfJoining);
    sizes.set(key, (sizes.get(key) ?? 0) + 1);
  }
  return sizes;
}

export type Override = { included: boolean; reason: string } | null | undefined;

/** Where one person stands in the scheme. */
export function placePerson(person: SchemePerson, context: { companies: string[]; batchSizes: Map<string, number>; now: Date; override?: Override }): Placement {
  const trainee = isTrainee(person.designation);
  const sales = isSales(person);
  const operational = isOperational(person);
  const onRoll = person.rollType === "onroll";
  const thirdParty = person.rollType === "offroll";
  const rdc = context.companies.some((company) => norm(company) === norm(person.companyName));
  const joinsOn = person.dateOfJoining ? new Date(person.dateOfJoining.getTime() + JOIN_WAIT_DAYS * DAY) : null;
  const waiting = Boolean(joinsOn && joinsOn > context.now);
  const out = (why: string, nearMiss = false): Placement => ({ inScheme: false, category: null, salesTrainee: false, required: [...FUNCTIONS], why, nearMiss, joinsOn: null });

  // Always out, even when a Super Admin adds them (Dr Bhoon, 2027-01-01).
  const bar = barredWhy(person);
  if (bar) return { ...out(bar), barred: true };

  // A trainee engineer with no role yet is a campus engineer: plant work.
  const traineeOperational = operational || (trainee && !sales && /engineer/.test(norm(person.designation)) && !any(roleText(person), NOT_OPERATIONAL_WORDS));
  let category: Category | null = null;
  let why = "";
  let salesTrainee = false;
  if (onRoll && trainee) {
    if (!rdc) return out(`Trainee at ${person.companyName}, not an RDC company`);
    if (!traineeOperational && !sales) return out(`Trainee in a non-plant role (${person.masterRole || person.designation})`, true);
    const batch = person.dateOfJoining ? context.batchSizes.get(dayKey(person.dateOfJoining)) ?? 1 : 1;
    category = person.dateOfJoining && batch >= CUB_BATCH_SIZE ? "CUB" : "COLT";
    salesTrainee = sales && !traineeOperational;
    why = category === "CUB"
      ? `Campus batch: ${batch} trainees joined on the same day`
      : person.dateOfJoining ? `Trainee; ${batch === 1 ? "no other trainee" : "one other trainee"} joined on the same day` : "Trainee with no date of joining in the master";
  } else if (onRoll) {
    if (!rdc) return out(`On roll at ${person.companyName}, not an RDC company`);
    if (!person.plantCode) return out(operational ? "Operational role but no plant code (office)" : "Not at a plant", operational);
    if (!operational) return out(`At a plant, but not an operational role (${person.masterRole || person.designation || "no role"})`, !sales);
    category = "STAFF";
    why = `${person.masterRole || person.designation} at plant ${person.plantCode}`;
  } else if (thirdParty) {
    if (isSisterCompanySite(person.location) && (trainee || isBatchingOperator(person))) return out(`Third party at ${person.location}, a Robo/Ultrafine site`, true);
    if (trainee && (traineeOperational || sales || isBatchingOperator(person))) {
      category = "COLT_TP";
      salesTrainee = sales && !traineeOperational;
      why = salesTrainee ? "Third-party Sales trainee" : "Third-party trainee";
    } else if (isBatchingOperator(person)) {
      category = "STAFF_TP";
      why = "Batching Plant Operator on third party";
    } else {
      return out(trainee ? `Third-party trainee in a non-plant role (${person.masterRole || person.designation})` : "Third party, not a Batching Plant Operator", trainee);
    }
  } else {
    return out("Not in the employee master as on roll or third party");
  }

  const required: KaushalFunction[] = salesTrainee ? ["technical"] : [...FUNCTIONS];
  if (context.override && !context.override.included) return { inScheme: false, category, salesTrainee, required, why: `Removed by Super Admin: ${context.override.reason}`, nearMiss: false, joinsOn: null };
  if (waiting) return { inScheme: false, category, salesTrainee, required, why: `${why}. Comes in 30 days after joining`, nearMiss: false, joinsOn };
  return { inScheme: true, category, salesTrainee, required, why, nearMiss: false, joinsOn: null };
}

/** The rules left them out, or they are waiting, but a Super Admin added them. */
export function withOverride(placement: Placement, override: Override): Placement {
  if (placement.barred && override?.included) return { ...placement, why: `${placement.why}; the Super Admin's add does not count`, nearMiss: true };
  if (!override?.included || placement.inScheme || placement.barred) return placement;
  return { ...placement, inScheme: true, category: placement.category ?? "ADDED", why: `Added by Super Admin: ${override.reason}`, joinsOn: null };
}

// ---------- targets ----------

export type Target = { text: string; met: boolean; due: Date | null };

/**
 * Everyone covered does all three (Dr Bhoon, 2027-01-01: a plant is 5/5 only when all its people are Green in all
 * three). The trainee targets below are for absorption only: Cubs Green in all three within a year of joining; Colts
 * score 3.5 or more and Green in two within a year; Sales trainees Green in Technical within a year (and are not in
 * the Kaushal index).
 */
export function targetFor(placement: Pick<Placement, "category" | "salesTrainee">, colours: Record<KaushalFunction, Colour>, dateOfJoining: Date | null): Target {
  const greens = FUNCTIONS.filter((key) => colours[key] === "GREEN").length;
  const yearOn = (date: Date | null) => (date ? new Date(Date.UTC(date.getUTCFullYear() + 1, date.getUTCMonth(), date.getUTCDate())) : null);
  if (placement.salesTrainee) return { text: "For absorption: Green in Technical within a year of joining", met: colours.technical === "GREEN", due: yearOn(dateOfJoining) };
  if (placement.category === "CUB") return { text: "For absorption: Green in all three within a year of joining", met: greens === 3, due: yearOn(dateOfJoining) };
  if (placement.category === "COLT" || placement.category === "COLT_TP") {
    return { text: `For absorption: Kaushal score ${SCORE_TARGET} or more, Green in two functions within a year of joining`, met: kaushalScore(colours) >= SCORE_TARGET && greens >= 2, due: yearOn(dateOfJoining) };
  }
  return { text: "Green in all three", met: greens === 3, due: null };
}

/** The next course in their order in which they are not Green; null when all required are Green. */
export function firstFunction(colours: Record<KaushalFunction, Colour>, order: KaushalFunction[]): KaushalFunction | null {
  return order.find((key) => colours[key] !== "GREEN") ?? null;
}
